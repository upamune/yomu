import {
  claimTranslation,
  finishTranslation,
} from "../services/ai/translation-jobs.ts";
import { invoke } from "../services/ai/chat.ts";

export function mockTranslations(db) {
  return setInterval(() => {
    const run = crypto.randomUUID();
    const job = claimTranslation(db, run);
    if (job) {
      const mock = (store, provider, prompt, refs, purpose) => {
        if (provider !== "mock") {
          throw new Error("only fixture AI allowed");
        }
        return invoke(store, provider, prompt, refs, purpose);
      };
      void finishTranslation(db, job.id, run, mock, job.start);
    }
  }, 80).unref();
}
