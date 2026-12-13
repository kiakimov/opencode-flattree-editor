// Adapted from opencode-flat-review (MIT, Copyright (c) 2026 Konstantin Yakimov).
import type { MountedSession } from "@opencode/plugin/gui";

/** A shell submission is not a completion. Match the command, then its exit event. */
export async function runSessionAction(
  session: MountedSession, label: string, command: string, signal: AbortSignal, validate: () => void,
) {
  const client = session.server.client;
  const stop = new AbortController();
  const deadline = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(120_000)]);
  const helper = await client.session.create({
    location: { directory: session.directory }, title: `Flattree editor: ${label}`,
  }, { signal: deadline });
  const sessionID = helper.id;
  let submitted = false;
  let failure: Error | undefined;
  let close: (() => Promise<unknown>) | undefined;
  try {
    const events = client.event.subscribe({ types: ["session.shell.started", "session.shell.ended"], signal: deadline })[Symbol.asyncIterator]();
    close = async () => events.return?.();
    if ((await events.next()).done) throw new Error("Shell events unavailable.");
    const tagged = `${command}\n# Flattree editor ${crypto.randomUUID()}`;
    const completion = async () => {
      let id: string | undefined;
      while (true) {
        const next = await events.next();
        if (next.done) throw new Error("Shell event stream closed.");
        const event = next.value;
        if (event.type === "server.connected" || event.data.sessionID !== sessionID) continue;
        if (event.type === "session.shell.started" && event.data.shell.command === tagged) id = event.data.shell.id;
        if (!id || event.type !== "session.shell.ended" || event.data.shell.id !== id) continue;
        const { shell, output } = event.data;
        if (shell.status !== "exited" || shell.exit !== 0) throw new Error(`Command ${shell.status}, exit ${shell.exit ?? "unknown"}. ${output.output.slice(-500)}`);
        return;
      }
    };
    validate();
    deadline.throwIfAborted();
    submitted = true;
    await Promise.all([completion(), Promise.resolve().then(() => client.session.shell({ sessionID, command: tagged }, { signal: deadline }))]);
  } catch (error) {
    if (submitted) throw new Error(`Inspect command session ${sessionID} before retrying. ${String(error)}`);
    failure = error instanceof Error ? error : new Error(String(error));
  } finally {
    stop.abort();
    await close?.().catch(() => undefined);
  }
  try {
    await client.session.remove({ sessionID }, { signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    throw new Error(`${failure?.message ?? "Command succeeded"}; could not remove helper ${sessionID}: ${String(error)}`);
  }
  if (failure) throw failure;
}
