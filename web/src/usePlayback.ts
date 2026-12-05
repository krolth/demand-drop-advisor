import { useCallback, useEffect, useRef, useState } from 'react'

export const SPEEDS = [1, 10, 60] as const // sim-minutes per real second

/** Replay clock. `tRef` holds fractional sim-minutes (read it in animation loops); `t` is the integer minute for React. */
export function usePlayback(duration: number) {
  const tRef = useRef(0)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<number>(10)
  const playingRef = useRef(playing)
  const speedRef = useRef(speed)
  playingRef.current = playing
  speedRef.current = speed

  const seek = useCallback(
    (v: number) => {
      const c = Math.max(0, Math.min(duration - 1, v))
      tRef.current = c
      setT(Math.floor(c))
    },
    [duration],
  )

  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      if (playingRef.current) {
        const next = tRef.current + dt * speedRef.current
        if (next >= duration - 1) {
          tRef.current = duration - 1
          setPlaying(false)
        } else {
          tRef.current = next
        }
        const i = Math.floor(tRef.current)
        setT((prev) => (prev === i ? prev : i))
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [duration])

  return { t, tRef, playing, setPlaying, speed, setSpeed, seek, playingRef, speedRef }
}
