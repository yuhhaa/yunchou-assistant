<script setup lang="ts">
const props = withDefaults(
  defineProps<{ as?: "section" | "button"; max?: number }>(),
  { as: "section", max: 10 },
);

const canTilt = window.matchMedia(
  "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
);

function followPointer(event: PointerEvent) {
  if (event.pointerType !== "mouse" || !canTilt.matches) return;

  const card = event.currentTarget as HTMLElement;
  const bounds = card.getBoundingClientRect();
  const x = Math.max(
    0,
    Math.min(1, (event.clientX - bounds.left) / bounds.width),
  );
  const y = Math.max(
    0,
    Math.min(1, (event.clientY - bounds.top) / bounds.height),
  );
  card.style.setProperty(
    "--tilt-x",
    `${((0.5 - y) * props.max).toFixed(2)}deg`,
  );
  card.style.setProperty(
    "--tilt-y",
    `${((x - 0.5) * props.max).toFixed(2)}deg`,
  );
  card.style.setProperty("--tilt-glare-x", `${x * 100}%`);
  card.style.setProperty("--tilt-glare-y", `${y * 100}%`);
  card.classList.add("is-tilting");
}

function resetTilt(event: PointerEvent) {
  (event.currentTarget as HTMLElement).classList.remove("is-tilting");
}
</script>

<template>
  <component
    :is="as"
    class="tilt-card"
    @pointermove="followPointer"
    @pointerleave="resetTilt"
    @pointercancel="resetTilt"
  >
    <slot />
  </component>
</template>

<style scoped>
.tilt-card {
  position: relative;
}

@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {
  .tilt-card {
    transition:
      transform 360ms cubic-bezier(0.23, 1.32, 0.4, 1),
      border-color 180ms ease;
  }

  .tilt-card.is-tilting {
    transform: perspective(950px) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));
    transition-duration: 115ms, 180ms;
    transition-timing-function: ease-out, ease;
  }

  .tilt-card::after {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: radial-gradient(
      ellipse 58% 90% at var(--tilt-glare-x, 50%) var(--tilt-glare-y, 50%),
      color-mix(in srgb, var(--lemon) 28%, transparent),
      transparent 78%
    );
    opacity: 0;
    content: "";
    pointer-events: none;
    transition: opacity 180ms ease;
  }

  .tilt-card.is-tilting::after {
    opacity: 1;
  }
}
</style>
