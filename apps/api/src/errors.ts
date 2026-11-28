import type { ApiErrorCode, ApiErrorResponse } from "@cloud-platform/contracts";

export class ApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    message: string,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = "ApiError";
  }

  toResponse(): ApiErrorResponse {
    return { error: { code: this.code, message: this.message } };
  }
}

export function handleError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error) {
    if (error.name === "NameTakenError") return new ApiError("NAME_TAKEN", error.message, 409);
    if (error.name === "ProjectLimitError") return new ApiError("PROJECT_LIMIT_REACHED", error.message, 403);
    if (error.name === "NoFreePortError") return new ApiError("NO_FREE_PORT", error.message, 409);
    if (error.name === "DeploymentInProgressError") return new ApiError("DEPLOYMENT_IN_PROGRESS", error.message, 409);
    if (error.name === "DeployError") return new ApiError("INTERNAL_ERROR", error.message, 500);
    if (error.name === "ZodError") return new ApiError("INVALID_INPUT", error.message, 400);
  }
  return new ApiError("INTERNAL_ERROR", "An unexpected error occurred", 500);
}

export function asyncHandler(
  fn: (req: Express.Request, res: Express.Response, next: Express.NextFunction) => Promise<void>,
) {
  return (req: Express.Request, res: Express.Response, next: Express.NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}