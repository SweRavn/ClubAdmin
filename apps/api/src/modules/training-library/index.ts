// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the training library (P3.13, ADR 0078). Plans on
// activities and series (part B) read versions with `versionsInTx`.
export { TRAINING_PERSON_REFERENCES } from "./training.references.ts";
export { TrainingLibraryModule } from "./training-library.module.ts";
export { type TrainingContext, TrainingLibraryService } from "./training-library.service.ts";
