import { memo, useLayoutEffect, useRef } from "react"
import type { Size } from "./scene"

// Stable dust and individual shapes, with no animation loop or external assets.
function random(seed: number) {
  return () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

function brush(ctx: CanvasRenderingContext2D) {
  function point(x: number, y: number, r: number, color: string, opacity: number) {
    ctx.globalAlpha = opacity
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  function mist(x: number, y: number, r: number, color: string, opacity: number) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(0.38, color + "63")
    g.addColorStop(1, color + "00")
    ctx.globalAlpha = opacity
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
  }
  return { point, mist }
}

// Rasterise the haze once at low resolution, even while resizing multiple panes.
function makeHaze() {
  const tile = document.createElement("canvas")
  tile.width = 540
  tile.height = 340
  const ctx = tile.getContext("2d")
  if (!ctx) return tile
  const grid = Float32Array.from({ length: 65536 }, random(955))
  function noise(x: number, y: number) {
    const col = Math.floor(x),
      row = Math.floor(y)
    const i = col + row * 256
    const dx = x - col,
      dy = y - row
    const u = dx * dx * (3 - 2 * dx),
      v = dy * dy * (3 - 2 * dy)
    const at = (n: number) => grid[n & 65535] * (1 - u) + grid[(n + 1) & 65535] * u
    return at(i) * (1 - v) + at(i + 256) * v
  }
  const image = ctx.createImageData(tile.width, tile.height)
  for (let j = 0, k = 0; j < tile.height; ++j)
    for (let i = 0; i < tile.width; ++i) {
      const u = i / tile.width,
        v = j / tile.height
      const x = 6 * u + 1.5 * noise(4 * u, 4 * v),
        y = 5 * v + 1.5 * noise(5 * u + 10, 6 * v)
      const cloud =
        0.5 * noise(x, y) +
        0.26 * noise(x * 2, y * 2) +
        0.14 * noise(x * 5, y * 5) +
        0.07 * noise(x * 12, y * 12) +
        0.03 * noise(x * 30, y * 30)
      const band = v - 0.7 + 0.48 * u + 0.18 * (noise(x + 23, y + 7) - 0.5)
      const blue = Math.min(1, u * 1.5)
      image.data[k++] = 36 + u * 50
      image.data[k++] = 154 - 45 * blue
      image.data[k++] = 160 + 55 * blue
      image.data[k++] = Math.max(0, cloud - 0.25) ** 1.6 * (28 + 194 * Math.exp(-band * band * 15))
    }
  ctx.putImageData(image, 0, 0)
  return tile
}

let haze: HTMLCanvasElement | undefined

function paintSky(canvas: HTMLCanvasElement, w: number, h: number, light: boolean) {
  const ratio = Math.min(devicePixelRatio || 1, 2)
  canvas.width = Math.round(w * ratio)
  canvas.height = Math.round(h * ratio)
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.scale(ratio, ratio)
  if (light) {
    const rnd = random(747)
    const { point, mist } = brush(ctx)
    for (let i = 0; i < (w * h) / 1280; i++) {
      const x = rnd() * w,
        y = rnd() * h,
        r = 0.25 + rnd() ** 4 * 1.1
      point(x, y, r, "#366780", 0.065 + rnd() * 0.17)
      if (r > 1.02) mist(x, y, 7, "#5895aa", 0.11)
    }
    return
  }
  ctx.globalAlpha = 0.8
  ctx.drawImage((haze ??= makeHaze()), 0, 0, w, h)
  const rand = random(717)
  const { point, mist } = brush(ctx)
  for (let i = 0; i < (w * h) / 365; i++) {
    const x = rand() * w,
      y = rand() * h
    const r = 0.28 + rand() ** 6 * 0.8,
      alpha = 0.12 + rand() ** 3 * 0.52
    point(x, y, r, "#bcd8fa", alpha)
    if (alpha > 0.4 && r > 0.93) {
      mist(x, y, 4, "#b0dfff", 0.18)
      ctx.fillStyle = "#cceaff"
      ctx.fillRect(x - 3, y - 0.35, 6, 0.7)
      ctx.fillRect(x - 0.35, y - 3, 0.7, 6)
    }
  }
}

export const Sky = memo(function Sky({ w, h, light }: Size & { light: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current!
    if (w && h) paintSky(canvas, canvas.clientWidth, canvas.clientHeight, light)
  }, [w, h, light])
  return <canvas className="rc-sky" ref={ref} aria-hidden="true" />
})

function paintStar(
  canvas: HTMLCanvasElement,
  id: string,
  color: string,
  group: boolean,
  light: boolean,
) {
  // Fixed resolution sprites scale with rank, view size and zoom; never redraw on pan.
  const radius = group ? 130 : 48
  canvas.width = canvas.height = radius * 4
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.scale(2, 2)
  ctx.translate(radius, radius)
  ctx.globalCompositeOperation = light ? "source-over" : "lighter"
  const { point, mist } = brush(ctx)
  const rand = random(
    Array.from(id).reduce((v, k) => Math.imul(37, v) + k.charCodeAt(0), 137) * 53339,
  )
  if (group) {
    const angle = (rand() - 0.5) * 2.3,
      tilt = 0.5 + rand() * 0.24
    const phase = rand() * Math.PI * 2
    ctx.save()
    ctx.rotate(angle)
    ctx.scale(1, tilt)
    mist(0, 0, radius, color, 0.16)
    mist(0, 0, 84, color, 0.19)
    for (let i = 0; i < 910; i++) {
      const r = rand() ** 1.25
      const a = phase + r * 4.4 + ((i % 3) * Math.PI * 2) / 3 + (rand() + rand() - 1) * 1.3
      const x = Math.cos(a) * r * 101 + (rand() + rand() - 1) * 18
      const y = Math.sin(a) * r * 101 + (rand() + rand() - 1) * 22
      if (i < 66) mist(x, y, 12 + rand() * 23, color, 0.021 * (1 - 0.6 * r))
      else if (Math.hypot(x, y * tilt) > 7) {
        const bright = rand()
        if (bright > 0.987) mist(x, y, 4, color, 0.5)
        point(
          x,
          y,
          0.28 + bright ** 8 * 0.86,
          bright > 0.92 ? "#f5fbff" : color,
          (0.27 + 0.72 * rand()) * (1 - 0.55 * r),
        )
      }
    }
    ctx.restore()
  }
  // Keep the bright core and diffraction spikes clear of the title and the
  // proposal tag. The surrounding dust still distinguishes groups from leaves.
  const r = group ? 5.2 : 3.6
  mist(0, 0, r * 8, color, 0.32)
  mist(0, 0, r * 3.5, color, 0.53)
  for (let axis = 0; axis < 2; axis++) {
    ctx.rotate(Math.PI / 2)
    ctx.globalAlpha = 0.78
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, -r * 3.9)
    ctx.lineTo(1.1, 0)
    ctx.lineTo(0, r * 3.9)
    ctx.lineTo(-1.1, 0)
    ctx.fill()
  }
  point(0, 0, r * 0.81, "#faffff", 1)
}

// Daylight nodes are part of the same DOM control as the label. Their
// silhouette never depends on the first canvas paint or GPU backing store.
export const DayStar = memo(function DayStar({ id, group }: { id: string; group: boolean }) {
  const rnd = random(
    Array.from(id).reduce((v, k) => Math.imul(37, v) + k.charCodeAt(0), 137) * 53339,
  )
  const angle = -34 + 26 * rnd()
  const flatten = 0.34 + rnd() * 0.15
  const phase = rnd() * 150 + 15
  const dust = group
    ? Array.from({ length: 3 }, (_, index) => {
        let d = ""
        for (let i = 0; i < [82, 36, 14][index]; i++) {
          const a = rnd() * 2 * Math.PI,
            r = 31 + rnd() * 44
          d +=
            "M" +
            (Math.cos(a) * r).toFixed(1) +
            " " +
            (Math.sin(a) * r * flatten + (rnd() - 0.5) * 11).toFixed(1) +
            "h.01"
        }
        return (
          <path
            key={index}
            d={d}
            strokeWidth={[0.7, 1.25, 2.1][index]}
            strokeOpacity={[0.23, 0.29, 0.35][index]}
          />
        )
      })
    : null
  return (
    <span aria-hidden="true" className="rc-day" data-group={group ? "true" : "false"}>
      {group && (
        <svg className="rc-orbits" viewBox="-100 -100 200 200" fill="none">
          <g transform={"rotate(" + angle + ")"} stroke="currentColor" strokeLinecap="round">
            {dust}
            <ellipse rx="49" ry={49 * flatten} opacity=".28" strokeWidth=".9" />
            <ellipse rx="32" ry={32 * flatten} opacity=".55" strokeWidth="1.1" />
          </g>
        </svg>
      )}
      <i className="rc-globe" />
      {group && (
        <svg className="rc-orbits" viewBox="-100 -100 200 200" fill="none">
          <g transform={"rotate(" + angle + ")"} stroke="currentColor">
            <path
              d={"M-32 0 A 32 " + 32 * flatten + " 0 0 0 32 0"}
              strokeWidth="1.65"
              opacity=".82"
            />
            <circle
              cx={Math.cos((phase * Math.PI) / 180) * 32}
              cy={Math.sin((phase * Math.PI) / 180) * 32 * flatten}
              r="3.8"
              fill="currentColor"
              stroke="white"
              strokeWidth="1.25"
            />
          </g>
        </svg>
      )}
    </span>
  )
})

export const Starlight = memo(function Starlight({
  light,
  id,
  color,
  group,
}: {
  id: string
  light: boolean
  color: string
  group: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => paintStar(ref.current!, id, color, group, light), [id, color, group, light])
  return <canvas ref={ref} aria-hidden="true" />
})
