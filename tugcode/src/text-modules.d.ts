/** A Markdown file imported `with { type: "text" }`: its text, built into the binary. */
declare module "*.md" {
  const text: string;
  export default text;
}
