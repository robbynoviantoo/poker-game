import { useEffect, useRef } from 'react'

type Snowflake = {
  x: number
  y: number
  radius: number
  speedY: number
  driftX: number
  swayAmp: number
  swaySpeed: number
  swayPhase: number
  alpha: number
  rotation: number
  rotationSpeed: number
  crystal: boolean
}

function createFlake(width: number, height: number, scatterY: boolean): Snowflake {
  const depthRoll = Math.random()
  if (depthRoll < 0.45) {
    // Far layer: fine crisp background dust
    return {
      x: Math.random() * width,
      y: scatterY ? Math.random() * height : -8 - Math.random() * 24,
      radius: 0.9 + Math.random() * 0.7,
      speedY: 16 + Math.random() * 11,
      driftX: 2 + Math.random() * 5,
      swayAmp: 6 + Math.random() * 8,
      swaySpeed: 0.55 + Math.random() * 0.5,
      swayPhase: Math.random() * Math.PI * 2,
      alpha: 0.18 + Math.random() * 0.16,
      rotation: 0,
      rotationSpeed: 0,
      crystal: false
    }
  }
  if (depthRoll < 0.84) {
    // Mid layer: soft ambient snow dots
    return {
      x: Math.random() * width,
      y: scatterY ? Math.random() * height : -12 - Math.random() * 32,
      radius: 1.6 + Math.random() * 1.0,
      speedY: 28 + Math.random() * 16,
      driftX: 4 + Math.random() * 8,
      swayAmp: 10 + Math.random() * 12,
      swaySpeed: 0.7 + Math.random() * 0.6,
      swayPhase: Math.random() * Math.PI * 2,
      alpha: 0.3 + Math.random() * 0.24,
      rotation: 0,
      rotationSpeed: 0,
      crystal: false
    }
  }
  // Near foreground accent: soft crystal & crisp flakes
  return {
    x: Math.random() * width,
    y: scatterY ? Math.random() * height : -16 - Math.random() * 40,
    radius: 2.6 + Math.random() * 1.3,
    speedY: 42 + Math.random() * 20,
    driftX: 6 + Math.random() * 10,
    swayAmp: 14 + Math.random() * 14,
    swaySpeed: 0.85 + Math.random() * 0.65,
    swayPhase: Math.random() * Math.PI * 2,
    alpha: 0.42 + Math.random() * 0.22,
    rotation: Math.random() * Math.PI,
    rotationSpeed: (Math.random() - 0.5) * 0.55,
    crystal: Math.random() < 0.55
  }
}

function drawCrystalFlake(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, rotation: number, alpha: number): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rotation)
  ctx.strokeStyle = `rgba(236, 244, 255, ${alpha})`
  ctx.lineWidth = 0.9
  ctx.lineCap = 'round'
  for (let arm = 0; arm < 3; arm += 1) {
    const angle = (arm * Math.PI) / 3
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    ctx.beginPath()
    ctx.moveTo(-cos * radius, -sin * radius)
    ctx.lineTo(cos * radius, sin * radius)
    ctx.stroke()
  }
  ctx.restore()
}

export function ChristmasSnowfall({ enabled }: { enabled: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!enabled) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reducedMotionQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null

    let width = window.innerWidth
    let height = window.innerHeight
    let dpr = Math.min(window.devicePixelRatio || 1, 2)
    let flakes: Snowflake[] = []

    const syncTargetCount = (scatterExisting: boolean) => {
      const target = Math.min(108, Math.max(44, Math.round((width * height) / 14500)))
      while (flakes.length < target) {
        flakes.push(createFlake(width, height, scatterExisting))
      }
      if (flakes.length > target) {
        flakes.length = target
      }
    }

    const resizeCanvas = () => {
      width = Math.max(1, window.innerWidth)
      height = Math.max(1, window.innerHeight)
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      syncTargetCount(flakes.length === 0)
      for (const flake of flakes) {
        if (flake.x > width) flake.x = Math.random() * width
        if (flake.y > height) flake.y = Math.random() * height
      }
    }

    resizeCanvas()

    let rafId = 0
    let lastTime = performance.now()
    let elapsed = 0

    const renderFrame = (now: number, staticOnly = false) => {
      const dt = staticOnly ? 0 : Math.min(0.05, Math.max(0, (now - lastTime) / 1000))
      lastTime = now
      elapsed += dt

      ctx.clearRect(0, 0, width, height)

      for (let idx = 0; idx < flakes.length; idx += 1) {
        const flake = flakes[idx]
        if (!staticOnly) {
          flake.y += flake.speedY * dt
          flake.x += flake.driftX * dt
          flake.rotation += flake.rotationSpeed * dt

          if (flake.y - flake.radius > height + 10) {
            flakes[idx] = createFlake(width, height, false)
            continue
          }
          if (flake.x > width + 18) flake.x = -14
          else if (flake.x < -18) flake.x = width + 14
        }

        const swayX = flake.x + Math.sin(elapsed * flake.swaySpeed + flake.swayPhase) * flake.swayAmp
        if (flake.crystal) {
          drawCrystalFlake(ctx, swayX, flake.y, flake.radius * 1.35, flake.rotation, flake.alpha)
        } else {
          ctx.beginPath()
          ctx.arc(swayX, flake.y, flake.radius, 0, Math.PI * 2)
          ctx.fillStyle = `rgba(236, 244, 255, ${flake.alpha})`
          ctx.fill()
        }
      }
    }

    const step = (now: number) => {
      if (document.hidden || reducedMotionQuery?.matches) {
        rafId = 0
        return
      }
      renderFrame(now, false)
      rafId = window.requestAnimationFrame(step)
    }

    const startOrRender = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      if (reducedMotionQuery?.matches) {
        renderFrame(performance.now(), true)
        return
      }
      if (!document.hidden) {
        lastTime = performance.now()
        rafId = window.requestAnimationFrame(step)
      }
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId)
          rafId = 0
        }
      } else {
        startOrRender()
      }
    }

    window.addEventListener('resize', resizeCanvas, { passive: true })
    document.addEventListener('visibilitychange', onVisibilityChange)
    reducedMotionQuery?.addEventListener?.('change', startOrRender)
    startOrRender()

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resizeCanvas)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      reducedMotionQuery?.removeEventListener?.('change', startOrRender)
      ctx.clearRect(0, 0, width, height)
    }
  }, [enabled])

  if (!enabled) return null
  return <canvas ref={canvasRef} className="christmas-snow-canvas" aria-hidden="true" />
}
