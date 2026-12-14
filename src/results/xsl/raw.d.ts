// Vite raw imports: the XSL style sheets ship inside the main bundle as strings.
declare module '*.xsl?raw' {
  const text: string;
  export default text;
}
