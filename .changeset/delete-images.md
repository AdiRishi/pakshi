---
"@pakshi/media-runtime": minor
"@pakshi/media-service": minor
"@pakshi/content-runtime": minor
"@pakshi/staff": minor
---

Staff with the new permission `media.delete` can delete an image that nothing uses, with its files. Otherwise Studio lists the entries that need it. A module that shows images calls `uses` on the `Media` service in place of `showWhile`, and says when an image is public, when it is needed and where staff find it.
