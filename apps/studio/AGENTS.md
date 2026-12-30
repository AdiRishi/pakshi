# Studio

- Keep Studio's interface language separate from the content language staff are editing. Put page copy beside its screen with [`inLanguages` and `useWords`](src/i18n/words.ts). An English interface can edit a French publication.
- For [content actions](src/actions/panel.tsx), take the available actions from the selected language in `content.online`. Keep confirmation tied to what staff reviewed. [Ask again](tests/integration/site-actions.test.tsx) if a colleague changes it or the editor switches languages.
- Compare [what staff chose](src/saving/merge.ts) when merging edits. A renewed private image URL can still represent the same image. Keep independent edits and let staff resolve conflicting ones.
- For autosave changes, [test typing during a save and losing the reply](tests/unit/content/draft.test.ts). A late response must leave newer typing intact. The first save of a new entry can succeed even when its reply never arrives.
