/**
 * Why a test that saves an existing workflow is marked "fixme". cyoda-go 0.9.1
 * exports every workflow with schema version 1.5, and the editor's own check
 * knows versions up to 1.4 only (conditionCatalog.ts), so it refuses to save.
 * With 1.4 in that answer these tests pass.
 */
export const REFUSES_SCHEMA_1_5 = {
  annotation: {
    type: 'fixme',
    description: 'The workflow editor refuses to save the schema version 1.5 of cyoda-go 0.9.1',
  },
};
