export default {
  fetch() {
    return new Response("External requests are disabled in previews.", { status: 403 });
  },
} satisfies ExportedHandler;
