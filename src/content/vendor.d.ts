// Vendored Playwright code refers to this package's types, and it isn't installed (the code that
// would use it never runs in Foxwright).
declare module 'yaml' {
  export const parseDocument: any;
  export type ParseOptions = any;
  export type Range = any;
  export type YAMLError = any;
  export class LineCounter { [member: string]: any; }
  export class Scalar<T = unknown> { value: T; [member: string]: any; }
  export class YAMLSeq { [member: string]: any; }
  export class YAMLMap { [member: string]: any; }
}
