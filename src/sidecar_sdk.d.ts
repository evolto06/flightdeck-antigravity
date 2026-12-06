declare module 'sidecar_sdk' {
  export interface ResponseOptions {
    contentType?: string;
    status?: number;
    headers?: Record<string, string>;
  }

  export class Response {
    body: string | Buffer;
    contentType: string;
    status: number;
    headers?: Record<string, string>;
    constructor(body: string | Buffer, options?: ResponseOptions);
  }

  export interface SidecarConfig {
    projectId?: string;
    conversationId?: string;
  }

  export class SidecarApp {
    readonly config: SidecarConfig;
    page(path: string, handler: () => string | Response | Promise<string | Response>): void;
    api(
      path: string,
      handler: (data: Record<string, unknown>) => unknown | Promise<unknown>,
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE',
    ): void;
    run(): Promise<unknown>;
    close(): Promise<void>;
  }
}
