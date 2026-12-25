import { isCodedError } from '../core/errors';
import type { CommandName, CommandResponse, ErrorCode, RequestContext } from '../types/protocol';
import { isCommandName } from '../types/protocol';

export type CommandHandler = (payload: unknown, context: RequestContext) => Promise<unknown> | unknown;

export type CommandHandlers = Partial<Record<CommandName, CommandHandler>>;

export interface Router {
  handle(request: unknown, context: RequestContext): Promise<CommandResponse>;
}

function errorResponse(code: ErrorCode, message: string): CommandResponse {
  return { ok: false, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createRouter(handlers: CommandHandlers): Router {
  return {
    async handle(request: unknown, context: RequestContext): Promise<CommandResponse> {
      if (!isRecord(request) || request.kind !== 'cubbytab.command' || typeof request.name !== 'string') {
        return errorResponse('INVALID_INPUT', '无效的命令请求');
      }
      if (!isCommandName(request.name)) {
        return errorResponse('INVALID_INPUT', '未知命令');
      }
      const handler = handlers[request.name];
      if (!handler) {
        return errorResponse('INVALID_INPUT', '未知命令');
      }
      try {
        const data = await handler(request.payload, context);
        return { ok: true, data };
      } catch (error) {
        if (isCodedError(error)) {
          return errorResponse(error.code, error.message);
        }
        return errorResponse('INVALID_STATE', '后台处理失败，请重试');
      }
    },
  };
}
