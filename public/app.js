// Sends the resume and job description to the server's /api/review route
// and shows the report it sends back.

const form = document.getElementById('review-form');
const submitButton = document.getElementById('submit');
const statusEl = document.getElementById('status');
const metaEl = document.getElementById('meta');
const reportEl = document.getElementById('report');

function setStatus(text, isError = false) {
    statusEl.textContent = text;
    statusEl.classList.toggle('error', isError);
}

form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const resume = form.elements.resume.value.trim();
    const jd = form.elements.jd.value.trim();

    submitButton.disabled = true;
    setStatus('Reviewing... this can take a minute or two.');
    metaEl.textContent = '';
    reportEl.hidden = true;

    try {
        const res = await fetch('/api/review', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ resume, jd }),
        });

        // The server sends JSON for both success and failure.
        const body = await res.json();

        if (!res.ok) {
            setStatus(body.message || `Request failed with status ${res.status}.`, true);
            return;
        }

        // textContent, not innerHTML: the report is text from labd, so it is shown as plain text.
        reportEl.textContent = body.report;
        reportEl.hidden = false;
        metaEl.textContent = `Saved to ${body.file}` +
            (body.credits ? ` · ${body.credits.percentLeft}% of your labd allowance left` : '');
        setStatus('Done.');
    } catch (err) {
        // A network failure or the server being down ends up here.
        setStatus('Could not reach the server. Is it running?', true);
    } finally {
        submitButton.disabled = false;
    }
});
