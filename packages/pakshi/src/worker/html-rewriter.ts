interface RewrittenElement {
  getAttribute(name: string): string | null;
  remove(): void;
  onEndTag(handler: () => void): void;
}
interface DocumentEnd {
  append(content: string, options: { readonly html: true }): void;
}
interface Rewriter {
  on(selector: string, handlers: { element(element: RewrittenElement): void }): Rewriter;
  onDocument(handlers: { end(end: DocumentEnd): void }): Rewriter;
  transform(response: Response): Response;
}

/** Cloudflare's own class, which changes a page while it goes by. */
declare const HTMLRewriter: new () => Rewriter;
export const rewriter = () => new HTMLRewriter();
