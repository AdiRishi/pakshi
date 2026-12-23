export default {
  fetch(request, env) {
    return env.DISPATCHER.fetch(request);
  },
} satisfies ExportedHandler<{ DISPATCHER: Fetcher }>;
