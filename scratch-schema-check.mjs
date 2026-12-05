import { Review } from './models/Review.js';

const ok = new Review({
    scores: { overall: 72, keywords: 80 },
    matchedSkills: ['git'],
    missingSkills: ['docker'],
    immediateChanges: [{ priority: 1, action: 'Add Docker' }],
    jobDescriptionHash: 'a'.repeat(64),
});
await ok.validate();
console.log('valid review passes');

const bad = new Review({ scores: { overall: 150 }, jobDescriptionHash: 'x' });
try {
    await bad.validate();
    console.log('BAD: invalid review passed');
} catch (e) {
    console.log('invalid review rejected:', Object.keys(e.errors).join(', '));
}
