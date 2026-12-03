// The default config files are bundled into the engine as text (import ... with { type: 'text' }).
declare module '*.yaml' {
  const text: string;
  export default text;
}
