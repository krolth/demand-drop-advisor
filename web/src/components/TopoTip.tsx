import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ApproachCode } from '../types'

export interface TipInfo {
  title: string
  what: string
  read?: string[]
}

const PLATFORM_WHAT =
  "The platform's own sign-in network. Players sign in here first and are then passed to our sign-on gateway. Its public status page says whether the provider itself is up."
const PLATFORM_READ = [
  'Online: players from this platform currently in a game.',
  'Sign-ons/min: players trying to get in this minute.',
  'PROVIDER DOWN: the platform is down. Players cannot reach us, so more servers would not help.',
  "BLOCKED: the provider is up but our side rejects this platform (for example an expired certificate).",
]

export const TIPS: Record<string, TipInfo> = {
  'lane-players': {
    title: 'Players',
    what: 'Where demand comes from: three platforms, each with its own sign-in provider. Their outages are outside our control.',
  },
  'lane-services': {
    title: 'Our services',
    what: 'The services we run between the platforms and the game servers. Every sign-on passes through all three, top to bottom.',
  },
  'lane-fleet': {
    title: 'Fleet',
    what: 'The game servers we pay for, and the advisor that decides how many to keep during a drop.',
  },
  console_a: { title: 'Console A', what: PLATFORM_WHAT, read: PLATFORM_READ },
  console_b: { title: 'Console B', what: PLATFORM_WHAT, read: PLATFORM_READ },
  pc: { title: 'PC', what: PLATFORM_WHAT, read: PLATFORM_READ },
  gateway: {
    title: 'Sign-on gateway',
    what: 'Our front door. Every sign-on from every platform hits it first. If it fails, nobody gets in however many servers are running: a global fault on our side.',
    read: [
      'Req/min: sign-on requests arriving; ok: how many got through.',
      'Rejected: share turned away because no server had room.',
      'Bar: share of requests that succeeded.',
    ],
  },
  auth: {
    title: 'Auth / session',
    what: "Checks each player's identity and certificates and opens a session. A certificate problem here can block one platform while the others keep working.",
    read: ['Sessions: players currently signed in.', 'ERROR shows the failure text when it breaks.'],
  },
  allocator: {
    title: 'Allocator',
    what: 'Matches each signed-in player to a game server with a free slot. When every server is full it turns players away, and they retry a minute later.',
    read: [
      'Placed/min: players given a server this minute.',
      'Rejected/min: turned away for lack of capacity (the cost of scaling down too far).',
      'Retrying: players queued to try again.',
    ],
  },
  fleet: {
    title: 'Game servers',
    what: 'The fleet we pay for, by the server-minute. Each server holds 100 players. A new server takes 8 minutes to start, and at most 400 can start per minute. Outside a drop a shared autoscaler follows demand.',
    read: [
      'Tiles: solid = busy, pale = idle (paid, empty), pulsing = starting, striped = draining.',
      'Paid/min counts every server you pay for, including starting and draining ones.',
      'Util: players divided by capacity.',
    ],
  },
  advisor: {
    title: 'Advisor',
    what: 'Wakes when players fall below 85% of their 30-minute peak and is asked again every 10 minutes until the drop ends. Each time it chooses: hold, scale down partially, or scale down fully.',
  },
  'edge-signon': {
    title: 'Sign-on flow',
    what: 'Players from this platform trying to sign in, per minute. Green dots are admitted, red dots are rejected. A dashed grey line means no traffic.',
  },
  'edge-session': { title: 'Session', what: 'Requests that passed the gateway moving on to authentication.' },
  'edge-allocate': { title: 'Allocate', what: 'Authenticated players asking the allocator for a game server.' },
  'edge-place': {
    title: 'Place',
    what: 'Players placed on a server. Red dots bursting into rings at the fleet end are players rejected because every server was full.',
  },
  'edge-policy': {
    title: 'Scale policy',
    what: "The advisor's decision applied to the fleet. The line lights up and marches for 2 minutes after each new decision.",
  },
}

export const ADVISOR_BY_APPROACH: Record<ApproachCode, string> = {
  A: 'Approach A (rules): players fell, so it releases servers. No model, no retrieval.',
  B: 'Approach B (forecast): compares players with a seasonal forecast, with a threshold and a 30-minute grace window. No model.',
  C: 'Approach C (agent): an LLM that calls tools, retrieves postmortems of past drops (PM) and runbooks (RB), then returns a structured decision.',
  H: 'Approach H (hold): reference policy that never scales down during a drop.',
}

/** Floating explanation card, rendered on <body> so the scaled topology stage neither shrinks nor clips it. */
export function TopoTip({ info, extra, now, x, y }: { info: TipInfo; extra?: string; now?: string; x: number; y: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x + 16, top: y + 16 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    let left = x + 16
    let top = y + 16
    if (left + r.width > window.innerWidth - 8) left = x - r.width - 16
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - r.height - 8)
    setPos({ left: Math.max(8, left), top })
  }, [x, y, info, now])
  return createPortal(
    <div className="topo-tip" ref={ref} style={pos} role="tooltip">
      <div className="topo-tip-title">{info.title}</div>
      <div>{info.what}</div>
      {extra && <div>{extra}</div>}
      {info.read && (
        <ul>
          {info.read.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {now && (
        <div className="topo-tip-now">
          <span>Right now</span>
          {now}
        </div>
      )}
    </div>,
    document.body,
  )
}
