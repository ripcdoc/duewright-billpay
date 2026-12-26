/** A problem the person can fix. Its message is shown on screen, so keep it plain. */
export class UserError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Runs money logic and turns its refusals into messages for the screen. */
export function orUserError<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw new UserError(error instanceof Error ? error.message : 'That could not be done');
  }
}
