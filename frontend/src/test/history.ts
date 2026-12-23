// Fake answers from the history endpoint, for tests that render a household's page.

export const historyPage = (
  entries: object[] = [],
  next_before: number | null = null,
  claims_hidden_until: string | null = null,
) => Response.json({ entries, next_before, claims_hidden_until })

export const historyEntry = (overrides: object = {}) => ({
  id: 1,
  occurred_at: '2027-01-02T19:30:00Z',
  table: 'guest',
  action: 'update',
  actor: 'admin',
  subject: 'Jane Doe',
  changes: [
    {
      field: 'nickname',
      before: 'Janie',
      after: 'JD',
      hidden: false,
    },
  ],
  ...overrides,
})
