// The stable reason a saved command's route may refuse with, plain so the console can read it
// without the schemas.

/// A 409 on a template write, check or run: the template moved on from the revision the caller
/// read. The sentence beside it may change; this code does not.
export const TEMPLATE_REVISION_CONFLICT = 'template_revision_conflict' as const;
