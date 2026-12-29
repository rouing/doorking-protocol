// Build-only ambient declarations for cross-runtime Web standard globals used in src/ (no DOM or Node lib).
// Never imported by src/*.ts, never emitted to dist/, and excluded from the published tarball.

interface AbortSignal {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

declare function setTimeout(handler: () => void, timeout?: number): object | number;
declare function clearTimeout(id: object | number | undefined): void;

declare const TextDecoder: {
  new (label?: string): { decode(input?: Uint8Array): string };
};

declare const performance: {
  now(): number;
};

declare const URL: {
  new (url: string): {
    readonly protocol: string;
    readonly hostname: string;
    readonly port: string;
  };
};
