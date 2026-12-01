import mongoose from 'mongoose';

const { Schema, model } = mongoose;

// One saved review: the scores, the skills found or missing, and the changes to make.
//
// STORED
//   - the scores (overall and the three breakdown scores)
//   - the job title the posting names (roleTitle)
//   - matched and missing skills, strengths, and prioritised changes
//   - a SHA-256 hash of the job description, so the same posting can be matched up
//     without keeping its text
//   - labd's response id, for support requests
//   - when the review was made (createdAt)
//
// NOT STORED
//   - the resume text, or any part of it. A resume holds personal data: name, contact
//     details, addresses and employers. The labd prompt asks for none of it back.
//   - the full job description text. The hash is enough to match a posting.
//   - the Markdown report. labd writes it from the resume, so it can quote personal
//     details. The server rebuilds the report from the fields above; only its file path is kept.
//   - the API key, or labd's credit numbers. Those belong to the server's config and
//     the learner's account, not to a review.

const scoreField = { type: Number, min: 0, max: 100 };

const changeSchema = new Schema(
    {
        priority: { type: Number, required: true, min: 1 },
        action: { type: String, required: true, trim: true, maxlength: 300 },
    },
    { _id: false },
);

const reviewSchema = new Schema(
    {
        roleTitle: { type: String, trim: true, maxlength: 200, default: '' },

        scores: {
            overall: { ...scoreField, required: true },
            keywords: scoreField,
            sections: scoreField,
            impact: scoreField,
        },

        matchedSkills: { type: [{ type: String, trim: true, maxlength: 100 }], default: [] },
        missingSkills: { type: [{ type: String, trim: true, maxlength: 100 }], default: [] },
        strengths: { type: [{ type: String, trim: true, maxlength: 300 }], default: [] },
        immediateChanges: { type: [changeSchema], default: [] },

        jobDescriptionHash: { type: String, required: true, index: true, match: /^[a-f0-9]{64}$/ },
        labdResponseId: { type: String, maxlength: 100 },
        reportFile: { type: String, maxlength: 200 },
    },
    { timestamps: true },
);

reviewSchema.index({ createdAt: -1 });

export const Review = model('Review', reviewSchema);
