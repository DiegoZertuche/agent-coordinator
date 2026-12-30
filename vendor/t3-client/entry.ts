// What the app takes from T3's own packages. build.sh bundles this into client.js.
import { ORCHESTRATION_V2_WS_METHODS, OrchestrationV2ThreadHistoryPage } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";
import { make } from "./rpc/session.ts";

export { applyThreadHistoryPage, applyThreadStreamItem, initialThreadStreamState } from "./state/threadStream.ts";
export { resolveUserMessagePresentation } from "./userMessage.ts";
export { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";
export { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT, replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
export { looksLikeInterimNarration } from "@t3tools/shared/orchestrationV2Timeline";
export {
  findTerminalTurnFoldAssistantIndex,
  selectRetainedTurnFoldAssistantIds,
  turnItemFoldReplyEntry,
} from "@t3tools/shared/turnFoldReplies";

/** Turns the JSON of an older page into what applyThreadHistoryPage expects. */
export const decodeHistoryPage: (json: unknown) => any = Schema.decodeUnknownSync(
  Schema.toCodecJson(OrchestrationV2ThreadHistoryPage) as any,
);

/** What a session can call: T3's threads, the three calls for files in a message, and what T3 is set to, which has the models of each provider. */
const METHODS = {
  ...ORCHESTRATION_V2_WS_METHODS,
  attachmentsCreateUploadUrl: WS_METHODS.attachmentsCreateUploadUrl,
  attachmentsDelete: WS_METHODS.attachmentsDelete,
  assetsCreateUrl: WS_METHODS.assetsCreateUrl,
  serverGetConfig: WS_METHODS.serverGetConfig,
};

const unwrap = <A>(exit: Exit.Exit<A, any>): A => {
  if (Exit.isSuccess(exit)) return exit.value;
  throw Cause.squash(exit.cause);
};
const run = async (effect: any): Promise<any> => unwrap(await Effect.runPromiseExit(effect));

/** One live connection. `socketUrl` already carries its one-use ticket. */
export async function openSession(o: { httpBase: string; socketUrl: string; environmentId: string }) {
  const scope: any = await run(Scope.make());
  const close = () => run(Scope.close(scope, Exit.void)) as Promise<void>;
  try {
    const factory = await run(make().pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal) as any));
    const session = await run(
      factory
        .connect({
          environmentId: o.environmentId,
          label: "T3",
          httpBaseUrl: o.httpBase,
          socketUrl: o.socketUrl,
          httpAuthorization: null,
          target: {
            _tag: "PrimaryConnectionTarget",
            environmentId: o.environmentId,
            label: "T3",
            httpBaseUrl: o.httpBase,
            wsBaseUrl: o.httpBase.replace(/^http/, "ws"),
          },
        })
        .pipe(Effect.provideService(Scope.Scope, scope)),
    );
    let timer: any;
    const late = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("T3 didn't answer in time.")), 15_000);
    });
    await Promise.race([run(session.ready), late]).finally(() => clearTimeout(timer));
    const call = (method: keyof typeof METHODS, input: unknown) => run(session.client[METHODS[method]](input));
    /** Resolves when T3 ends the stream, rejects when the connection breaks. */
    const stream = (
      method: keyof typeof ORCHESTRATION_V2_WS_METHODS,
      input: unknown,
      onItem: (item: any) => void,
    ): Promise<void> =>
      run(
        Stream.runForEach(session.client[ORCHESTRATION_V2_WS_METHODS[method]](input), (item: any) =>
          Effect.sync(() => onItem(item)),
        ),
      );
    return { call, stream, close };
  } catch (error) {
    await close();
    throw error;
  }
}
