// Vite `?raw` imports: the file's text as a string (used to ship host-side helpers inside the web bundle).
declare module '*?raw' {
  const content: string
  export default content
}
