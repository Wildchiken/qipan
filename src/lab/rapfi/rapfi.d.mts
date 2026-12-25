export interface RapfiModule {
  sendCommand(line: string): void;
  FS: { writeFile(path: string, data: Uint8Array | string): void };
}
declare const create: (opt: {
  locateFile?: (name: string) => string;
  arguments?: string[];
  wasmBinary?: ArrayBuffer;
  preRun: ((m: RapfiModule) => void)[];
  onReceiveStdout: (line: string) => void;
  onReceiveStderr: (line: string) => void;
}) => Promise<RapfiModule>;
export default create;
