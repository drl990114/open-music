import {
  IndependentNotationRenderer,
  type NotationRenderRequest,
} from "./notation-renderer.ts";
const renderer = new IndependentNotationRenderer();
self.onmessage = (
  event: MessageEvent<
    { id: number } & (
      | { type: "layout"; input: NotationRenderRequest }
      | { type: "fragment"; fragment: string; revision: number }
    )
  >,
) => {
  const request = event.data;
  try {
    const result =
      request.type === "layout"
        ? renderer.render(request.input)
        : renderer.fragment(request.fragment, request.revision);
    self.postMessage({ id: request.id, result });
  } catch (error) {
    self.postMessage({
      id: request.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
