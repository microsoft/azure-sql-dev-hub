import { config } from "../config.ts";
import { carryReview } from "./review-date.ts";
import { milestone } from "./diagnostics.ts";
import { available } from "../../packages/checks/controls.ts";
import type { Files } from "../../packages/contracts/index.ts";
import { confirmConnection, type Connection } from "../../packages/github/repository.ts";
import { ensure } from "../../packages/azure/arm.ts";
import { readLedger, type Ledger } from "../../packages/azure/history.ts";
import type { AzureSession } from "../../packages/azure/signin.ts";
import {
  retireEnvironment,
  inspect,
  managed,
  change,
  done,
  type ResourceAction,
  type Managed,
  type Scan,
} from "../../packages/azure/resources.ts";
import { recover, checkRelease } from "../../packages/azure/recovery.ts";
import { policyFor } from "./azure-target.ts";
import type { Environment, Journal, ProjectState } from "./journal.ts";

export type Setup = { base: Files; azure: AzureSession };
export interface ResourceView {
  target: Managed;
  scan: Scan;
  session: AzureSession;
}
export function resourceSource(project: ProjectState) {
  return project.environment?.release || project.interrupted;
}
async function management(book: Journal, { base, azure }: Setup) {
  const state = book.current();
  const source = resourceSource(state);
  const { saved } = state;
  ensure(saved && source && !state.deployment, "pending");
  const policy = await policyFor(saved, base, azure, source.plan);
  ensure(policy, "binding");
  return managed(saved.repo, policy, source);
}
async function record(book: Journal, view: ResourceView) {
  const {
    scan: { operation, state, checkedAt },
  } = view;
  const { etag, ...summary } = state;
  const { changing } = book.current();
  await book.commit({
    inventory: { operation, checkedAt, state: summary },
    ...(changing && operation === changing.operation && done(changing.action, state)
      ? { changing: undefined }
      : {}),
  });
  if (
    changing &&
    !book.current().changing &&
    (changing.action.startsWith("remove") || changing.action === "deleteDatabase")
  )
    milestone("resourceRemoved", Date.now() - Date.parse(changing.started));
  return view;
}
export async function refreshResources(book: Journal, setup: Setup) {
  const target = await management(book, setup);
  const scan = await inspect(setup.azure.arm, target);
  return record(book, { target, scan, session: setup.azure });
}
export async function applyResourceChange(
  book: Journal,
  setup: Setup,
  view: ResourceView,
  action: ResourceAction,
  confirmation: string,
) {
  ensure(!book.current().changing && view.session === setup.azure, "pending");
  const target = await management(book, setup);
  if (action === "start") await available(config, "start");
  const scan = await change(setup.azure.arm, target, view.scan, action, confirmation, async (changing) =>
    book.commit({ changing }),
  );
  return record(book, { target, scan, session: setup.azure });
}
export async function verifyRelease(
  book: Journal,
  setup: Setup,
  connection: Connection,
): Promise<Environment> {
  const target = await management(book, setup);
  const { environment, changing } = book.current();
  ensure(environment && target.release && !changing, "history");
  await checkRelease(setup.azure.arm, connection, target.repo, target.policy, target.release);
  const observed: Environment = {
    release: target.release,
    review: carryReview(book.current(), target.release),
    confirmedAt: new Date().toISOString(),
    manualAt: environment.manualAt,
    visitor: environment.visitor,
  };
  await book.commit({ environment: observed });
  return observed;
}
export async function findRecord(book: Journal, connection: Connection) {
  const { saved, deployment, changing } = book.current();
  ensure(saved && !deployment && !changing, "pending");
  await confirmConnection(connection, saved.repo);
  return readLedger(connection.api, saved.repo);
}
export async function adoptRecord(book: Journal, setup: Setup, connection: Connection, ledger: Ledger) {
  const { saved, pending, task, deployment, changing, environment } = book.current();
  ensure(saved && !deployment && !pending && !task && !changing, "pending");
  const policy = await policyFor(saved, setup.base, setup.azure, ledger.snapshot.plan);
  ensure(policy, "binding");
  const found = await recover(setup.azure.arm, connection, saved, policy, ledger);
  if (found.kind === "release") {
    const { release } = found;
    const known = environment?.release.receipt.operationId === release.receipt.operationId;
    await book.commit({
      environment: {
        release,
        review: carryReview(book.current(), release),
        confirmedAt: release.receipt.observedAt,
        imported: true,
        ...(known ? { manualAt: environment?.manualAt, visitor: environment?.visitor } : {}),
      },
      interrupted: undefined,
      inventory: undefined,
    });
  } else if (found.kind === "pending") {
    await book.commit({ deployment: found.operation });
  } else {
    await book.commit({ interrupted: found.operation, environment: undefined, inventory: undefined });
  }
  return found.kind;
}

export async function archiveRemoved(
  book: Journal,
  setup: Setup,
  connection: Connection,
  view: ResourceView,
) {
  const { changing, task, pending } = book.current();
  ensure(!changing && !task && !pending && view.session === setup.azure, "pending");
  const target = await management(book, setup);
  await retireEnvironment(setup.azure.arm, target, connection, view.scan);
  await book.commit({ interrupted: undefined, environment: undefined, inventory: undefined });
  milestone("environmentClosed");
}
