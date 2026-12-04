import { Plugin, Panel, Slot, MenuItem } from "@opencode/plugin/gui"
import type { PanelTab, SessionPanelMenuItem } from "@opencode/plugin/gui"
import { Monitor } from "./contract"
import type { MonitorState } from "./contract"
import { main } from "./main"
import { DesktopMonitor, MonitorStrip } from "./view"

export default Plugin.define({
  main,
  setup(ctx) {
    if (ctx.app.platform !== "desktop") return
    const client = ctx.main(Monitor)
    const connecting: MonitorState = { status: "Connecting", snapshot: null }
    const state = () => client.state() ?? connecting
    const tab: PanelTab = { id: "strata", title: "Strata", pinned: true, closable: false, fallback: true }
    const open = () => {
      const session = ctx.sessions.current()
      if (session) ctx.layout.open(`${ctx.id}:strata`, session)
    }
    ctx.add(Panel, {
      id: "strata",
      region: "side",
      width: "narrow",
      list: () => [tab],
      render: () => <DesktopMonitor state={state} compact={ctx.options.compact === true} />,
    })
    ctx.add(MenuItem, (): SessionPanelMenuItem => ({
      menu: "session.panel",
      id: "strata",
      title: "Strata monitor",
      description: state().status,
      run: open,
    }))
    if (ctx.options.showStatusStrip !== false) {
      ctx.add(Slot, {
        at: "window.bottom",
        order: 20,
        render: () => <MonitorStrip state={state} open={open} canOpen={!!ctx.sessions.current()} />,
      })
    }
  },
})
