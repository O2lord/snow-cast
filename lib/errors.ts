// An error whose message is safe and useful to show to a farmer or to a model.
// Anything else that gets thrown is treated as a bug and is not shown as-is.
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}
