/**
 * Sandcastle: one provider contract, `createSandbox`, and agent sessions run
 * by the session supervisor inside the sandbox.
 *
 * @packageDocumentation
 */

export { createSandbox } from "./createSandbox.js";
export { reattachSandbox } from "./reattachSandbox.js";
export { SandboxUnavailableError } from "./SandboxUnavailableError.js";
export { CreateSandboxError } from "./CreateSandboxError.js";
export { ExecFailedError } from "./ExecFailedError.js";
export type {
  CreateSandboxOptions,
  DetachableSandbox,
  DetachOptions,
  DetachReceipt,
  DetachStatus,
  EndedWork,
  ExecOptions,
  ExecResult,
  FinishReportDelivery,
  FollowOptions,
  ReattachSandboxOptions,
  RunningWork,
  Sandbox,
  SandboxStatus,
  StatusOptions,
} from "./Sandbox.js";
export { createSandboxProvider } from "./SandboxProvider.js";
export type {
  DetachCapability,
  ProviderCreateOptions,
  ProviderExecOptions,
  ProviderExecResult,
  ProviderSandbox,
  SandboxProvider,
  SandboxProviderConfig,
} from "./SandboxProvider.js";
export {
  claudeCode,
  codex,
  copilot,
  cursor,
  opencode,
  pi,
} from "./agents.js";
export type {
  AgentName,
  AgentProvider,
  ClaudeCodeAgentOptions,
  CodexAgentOptions,
  CopilotAgentOptions,
  CursorAgentOptions,
  OpenCodeAgentOptions,
  PiAgentOptions,
} from "./agents.js";
export type { ClaudeCodeConfig } from "./agent/claudeCodeConfig.js";
export type { CodexConfig } from "./agent/codexConfig.js";
export type { OpenCodeConfig } from "./agent/openCodeConfig.js";
export { Output } from "./Output.js";
export type {
  OutputDefinition,
  OutputObjectDefinition,
  OutputStringDefinition,
} from "./Output.js";
export type {
  AgentStreamEvent,
  OutputType,
  SendOptions,
  SendReceipt,
  SessionContextWindow,
  SessionExitReason,
  SessionOptions,
  SessionProcess,
  SessionRedaction,
  SessionResult,
  SessionSendOptions,
  SessionUsage,
} from "./Session.js";
export { SessionFailedError } from "./SessionFailedError.js";
export { SessionInputError } from "./SessionInputError.js";
export type { SessionInputErrorReason } from "./SessionInputError.js";
export { StructuredOutputError } from "./StructuredOutputError.js";
export { DetachError } from "./DetachError.js";
export type { DetachErrorReason } from "./DetachError.js";
export { SandboxDetachedError } from "./SandboxDetachedError.js";
export { verifyFinishReport } from "./verifyFinishReport.js";
export { FinishReportVerificationError } from "./FinishReportVerificationError.js";
export type { FinishReportVerificationFailure } from "./FinishReportVerificationError.js";
export type {
  DetachedWorkBase,
  FailedDetachedWork,
  FailedSessionReports,
  FailureReason,
  FinishReport,
  FinishReportDestination,
  OutputMap,
  ProcessReport,
  SessionReport,
  SessionReports,
  SucceededDetachedWork,
  VerifyFinishReportOptions,
} from "./FinishReport.js";
export type { SessionEvent } from "./SessionEvent.js";
