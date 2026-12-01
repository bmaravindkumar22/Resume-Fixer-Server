import express from 'express';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDB } from './db.js';
import { Review } from './models/Review.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPORTS_DIR = path.join(__dirname, 'reports');
const LABD_URL = 'https://agent.thedevlabs.io/v1/api/chat';
const MAX_FIELD_CHARS = 50_000;

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Builds the one prompt labd sees. It asks for JSON so the scores and skills can be stored
// as separate fields, and it asks labd to leave personal details out of every field.
function buildPrompt(resume, jd) {
    return [
        'You are reviewing a resume against a job description.',
        'Reply with only one JSON object, no prose, in this shape:',
        '{',
        '  "roleTitle": "job title from the posting",',
        '  "scores": { "overall": 0-100, "keywords": 0-100, "sections": 0-100, "impact": 0-100 },',
        '  "matchedSkills": ["skills the resume shows that the posting asks for"],',
        '  "missingSkills": ["skills the posting asks for that the resume does not show"],',
        '  "strengths": ["short points that match the posting"],',
        '  "immediateChanges": [{ "priority": 1, "action": "one concrete change to make" }]',
        '}',
        'Do not copy names, contact details, addresses or employers from the resume into any field.',
        'Only list a skill as matched if the resume truthfully shows it.',
        '',
        '<job_description>',
        jd,
        '</job_description>',
        '',
        '<resume>',
        resume,
        '</resume>',
    ].join('\n');
}

// Calls labd once. Throws an Error carrying the HTTP status and labd's error code.
async function askLabd(content) {
    const key = process.env.LABD_API_KEY;
    if (!key) {
        const err = new Error('LABD_API_KEY is not set. Add it to .env.');
        err.status = 500;
        err.code = 'missing_key';
        throw err;
    }

    const res = await fetch(LABD_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ messages: [{ role: 'user', content }], effort: 'medium' }),
        signal: AbortSignal.timeout(300_000),
    });

    const text = await res.text();
    let body;
    try {
        body = JSON.parse(text);
    } catch {
        body = { code: 'http_error', message: text.slice(0, 200) };
    }

    if (!res.ok) {
        const err = new Error(`labd ${res.status} ${body.code}: ${body.message}`);
        err.status = res.status;
        err.code = body.code;
        err.labdMessage = body.message;
        throw err;
    }
    return body;
}

// labd sometimes wraps JSON in a code fence. Strip that, parse, and check the fields we store.
function parseReview(text) {
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let data;
    try {
        data = JSON.parse(cleaned);
    } catch {
        throw badOutput();
    }

    const score = (v) => (Number.isInteger(v) && v >= 0 && v <= 100 ? v : undefined);
    const overall = score(data?.scores?.overall);
    if (overall === undefined) throw badOutput();

    const strings = (list, max) =>
        Array.isArray(list) ? list.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.slice(0, max)) : [];

    return {
        roleTitle: typeof data.roleTitle === 'string' ? data.roleTitle.slice(0, 200) : '',
        scores: {
            overall,
            keywords: score(data.scores.keywords),
            sections: score(data.scores.sections),
            impact: score(data.scores.impact),
        },
        matchedSkills: strings(data.matchedSkills, 100),
        missingSkills: strings(data.missingSkills, 100),
        strengths: strings(data.strengths, 300),
        immediateChanges: (Array.isArray(data.immediateChanges) ? data.immediateChanges : [])
            .filter((c) => c && Number.isInteger(c.priority) && c.priority >= 1 && typeof c.action === 'string')
            .map((c) => ({ priority: c.priority, action: c.action.slice(0, 300) })),
    };
}

function badOutput() {
    const err = new Error('labd returned an answer the server could not read.');
    err.status = 502;
    err.code = 'bad_model_output';
    err.labdMessage = 'The review came back in an unexpected format. Try again.';
    return err;
}

// Rebuilds a Markdown report from the stored fields. The report itself is not stored,
// because labd writes it from the resume and it can quote personal details.
function buildReport(r) {
    const list = (items, empty) => (items.length ? items.map((i) => `- ${i}`).join('\n') : empty);
    const changes = r.immediateChanges.length
        ? r.immediateChanges.sort((a, b) => a.priority - b.priority).map((c) => `${c.priority}. ${c.action}`).join('\n')
        : 'No immediate changes.';
    return [
        `# Resume review${r.roleTitle ? `: ${r.roleTitle}` : ''}`,
        '',
        `**Overall score:** ${r.scores.overall}/100`,
        r.scores.keywords !== undefined ? `- Keywords: ${r.scores.keywords}` : null,
        r.scores.sections !== undefined ? `- Sections: ${r.scores.sections}` : null,
        r.scores.impact !== undefined ? `- Impact: ${r.scores.impact}` : null,
        '',
        '## Matched skills',
        list(r.matchedSkills, 'None found.'),
        '',
        '## Missing skills',
        list(r.missingSkills, 'Nothing important is missing.'),
        '',
        '## Strengths',
        list(r.strengths, 'No clear strengths found.'),
        '',
        '## Immediate changes',
        changes,
    ].filter((line) => line !== null).join('\n');
}

// POST /api/review  { "resume": "...", "jd": "..." }
app.post('/api/review', async (req, res) => {
    const { resume, jd } = req.body ?? {};

    if (typeof resume !== 'string' || !resume.trim()) {
        return res.status(400).json({ code: 'bad_request', message: 'resume must be non-empty text.' });
    }
    if (typeof jd !== 'string' || !jd.trim()) {
        return res.status(400).json({ code: 'bad_request', message: 'jd must be non-empty text.' });
    }
    if (resume.length > MAX_FIELD_CHARS || jd.length > MAX_FIELD_CHARS) {
        return res.status(400).json({
            code: 'bad_request',
            message: `resume and jd must each be at most ${MAX_FIELD_CHARS} characters.`,
        });
    }

    try {
        const body = await askLabd(buildPrompt(resume.trim(), jd.trim()));
        const fields = parseReview(body.message.content);

        // Store the scores and skills, plus a hash of the posting. The resume and the JD text are not kept.
        const saved = await Review.create({
            ...fields,
            jobDescriptionHash: createHash('sha256').update(jd.trim()).digest('hex'),
            labdResponseId: body.id,
        });

        const report = buildReport(fields);
        const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
        const file = path.join('reports', `${id}.md`);
        await mkdir(REPORTS_DIR, { recursive: true });
        await writeFile(path.join(__dirname, file), report, 'utf8');

        res.json({
            id: saved._id,
            file: file.split(path.sep).join('/'),
            report,
            credits: body.credits,
        });
    } catch (err) {
        console.error(err.message);
        const status = err.status && err.status >= 400 ? err.status : 502;
        res.status(status).json({
            code: err.code ?? 'server_error',
            message: err.labdMessage ?? 'The review could not be completed. Try again later.',
        });
    }
});

const PORT = Number(process.env.PORT) || 3000;

// Connect to MongoDB first. If the database is unreachable, stop instead of serving requests that cannot be saved.
try {
    await connectDB();
} catch (err) {
    console.error(err.message);
    process.exit(1);
}

app.listen(PORT, () => {
    console.log(`Resume-Fixer server on http://localhost:${PORT}`);
});
