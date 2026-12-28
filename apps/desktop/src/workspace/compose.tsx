import type { Exchange, ResearchModule, SessionModule, ShellModule } from "./api"
import { TemporaryChat, type TestPort } from "./session/temporary"
import type { Diagnostic, Report } from "../reader/contracts"
import type { ResearchData, ReaderPort } from "./api"

// Keep one controller and revision cache per dataset, including while another is visible.
export function composeWorkspace(
  shell: ShellModule,
  research: ResearchModule,
  session: SessionModule,
  fixture: unknown,
  exchange: Exchange,
  snapshot?: unknown,
  port?: TestPort,
  study?: unknown,
  reader?: { diagnostics: Diagnostic[]; load: () => Promise<Report<ResearchData>> },
) {
  function bind(value: unknown) {
    const parsed = research.parseResearchData(value)
    const temporary = port && !parsed.reader ? new TemporaryChat(port) : undefined
    if (temporary && parsed.roles.some((r) => r.id === temporary.role.id))
      throw Error("临时测试标识冲突")
    const data = temporary ? { ...parsed, roles: [...parsed.roles, temporary.role] } : parsed
    return {
      data,
      controller: session.createChatController(data, temporary),
      storage: session.createWorkspaceStorage(exchange),
    }
  }
  const bindings = {
    ...bind(fixture),
    snapshot: snapshot === undefined ? undefined : bind(snapshot),
    study: study ? bind(study) : undefined,
  }
  const { Workspace } = shell
  const readerPort: ReaderPort | undefined = reader && {
    diagnostics: reader.diagnostics,
    async reload() {
      const { value, diagnostics } = await reader.load()
      return { value: value ? bind(value) : null, diagnostics }
    },
  }
  return function ResearchWorkspace({
    close,
    mode,
  }: {
    close: () => void
    mode?: "codex" | "mock"
  }) {
    return (
      <Workspace
        {...bindings}
        readerPort={readerPort}
        ResearchPane={research.ResearchPane}
        ChatPane={session.ChatPane}
        mode={mode}
        close={close}
      />
    )
  }
}
