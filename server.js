import express from 'express';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPORTS_DIR = path.join(__dirname, 'reports');
const LABD_URL = 'https://agent.thedevlabs.io/v1/api/chat';
const MAX_FIELD_CHARS = 50_000;

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Builds the one prompt labd sees: the resume and JD, and what the report should contain.
function buildPrompt(resume, jd) {
    return [
        'You are reviewing a resume against a job description.',
        'Write a Markdown report with these sections:',
        '1. Match score (0-100) and a one-line reason.',
        '2. Strengths that match the job description.',
        '3. Gaps: requirements the resume does not show.',
        '4. Concrete rewrites of the weakest resume bullets.',
        '5. Keywords from the job description to add, only where the candidate truthfully has the skill.',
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
        const report = body.message.content;

        const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
        const file = path.join('reports', `${id}.md`);
        await mkdir(REPORTS_DIR, { recursive: true });
        await writeFile(path.join(__dirname, file), report, 'utf8');

        res.json({
            id,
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
app.listen(PORT, () => {
    console.log(`Resume-Fixer server on http://localhost:${PORT}`);
});
