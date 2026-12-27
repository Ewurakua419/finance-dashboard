/**
 * A change the owner asked for that can't be made, with a plain-English
 * reason that is safe to show as-is (PRD §14.1: what happened, why, what to do).
 * The session turns it into a failed action without changing the workspace.
 */
export class ChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChangeError";
  }
}
