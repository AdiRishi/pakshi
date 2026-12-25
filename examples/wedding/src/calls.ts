import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { readAnswers } from "./answers";
import { readInvitation, saveAnswers } from "./invitation";
import { readPhotos, savePhoto } from "./photos";
import { readPlan } from "./plan";
import { site } from "./site";
import { languages } from "./wedding";

export const openFront = createServerFn()
  .validator(z.object({ language: z.enum(languages) }))
  .handler(async ({ data: { language } }) => {
    const [{ seo, headline, welcome }, { meeraPhone }, plan] = await Promise.all([
      site.data.home.get({ language }),
      site.data.settings.get(),
      readPlan(language),
    ]);
    return { language, seo, headline, welcome, meeraPhone, ...plan };
  });

const token = z.string().min(1).max(200);

export const openInvitation = createServerFn()
  .validator(z.object({ token, language: z.enum(languages).optional() }))
  .handler(({ data }) => readInvitation(data.token, data.language));

export const sendAnswers = createServerFn({ method: "POST" })
  .validator((form: FormData) => ({
    token: token.parse(form.get("token")),
    answers: readAnswers(form),
  }))
  .handler(({ data }) => saveAnswers(data.token, data.answers));

export const openPhotos = createServerFn()
  .validator(
    z.object({ token, language: z.enum(languages).optional(), cursor: z.string().optional() }),
  )
  .handler(({ data }) => readPhotos(data.token, data.language, data.cursor));

const upload = z.object({ token, photo: z.file() });

export const addPhoto = createServerFn({ method: "POST" })
  .validator((form: FormData) => upload.parse(Object.fromEntries(form)))
  .handler(({ data }) => savePhoto(data.token, data.photo));
