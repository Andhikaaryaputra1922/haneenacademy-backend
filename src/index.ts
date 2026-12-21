import { app } from "./app.js";
import { startTryoutJobScheduler } from "./modules/tryouts/tryout-jobs.js";

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`Backend listening on :${port}`);
  startTryoutJobScheduler(30_000);
});
