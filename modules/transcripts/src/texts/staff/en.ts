export const en = {
  "did.transcripts.write": "Had {thing} written down",
  paused:
    "The next part exceeds the daily transcription limit. Ask the administrator to raise it. Pakshi will check again automatically.",
  enoughToday:
    "There isn't enough transcription time left for the next part. Pakshi will resume automatically.",
  unavailable: "Pakshi couldn't check the transcription limit. It will try again automatically.",
  "job.write": 'The transcript of "{name}" isn\'t written yet',
  notHeard: "Cloudflare could not listen to it.",
  notHere:
    "Pakshi can't listen on this computer. It works once the site is online, because Cloudflare's AI does it.",
  "sound.aDay":
    "This file says that it is longer than a day. Cut it into shorter ones, or export it again if that isn't true.",
  "sound.cutOff":
    "The end of this file is missing, as after a download that was interrupted. Upload the whole file.",
  "sound.damaged": "Pakshi can't read this file. It may be damaged.",
  "sound.exportAgain": "Export it again as MP4 with AAC sound, or as MP3.",
  "sound.fragments": "This MP4 was recorded in fragments, as screen recorders and browsers do it.",
  "sound.gone": "This recording isn't there any more.",
  "sound.kind": "This isn't an MP4, an M4A, an MP3 or a WAV.",
  "sound.none": "This film has no sound.",
  "sound.notAac": "The sound in this file isn't AAC.",
  stoppedOnTheWay: "It stopped on the way. Start it again, and it goes on from there.",
  usedUp:
    "Cloudflare's free allowance for today is used up. It goes on tomorrow, or sooner once the Cloudflare account has the Workers Paid plan.",
  "sound.tooLarge": "So Pakshi can't cut it into pieces, and it is too long to hear in one go.",
} as const;
