<script setup>
// Y-axis range for one chart: Auto, or Manual with Min, Max and a grid step
// (0.1, 0.2, 0.5, 1 ...). The step also sets the number of decimals shown.
import { computed, ref } from "vue";
import Popover from "primevue/popover";
import SelectButton from "primevue/selectbutton";
import InputNumber from "primevue/inputnumber";
import Dropdown from "primevue/dropdown";
import Button from "primevue/button";
import { MAX_DIVISIONS, STEP_OPTIONS, chartAxes, decimalsOf, findSensor } from "../utils/chartBuild";

const emit = defineEmits(["apply"]);
const pop = ref(null);
const title = ref("");
const axes = ref([]);
const stepOptions = [{ label: "Auto", value: null }, ...STEP_OPTIONS.map((s) => ({ label: String(s), value: s }))];

function open(event, cfg, catalog, label) {
  title.value = label;
  axes.value = chartAxes(cfg, catalog).map((a) => {
    const r = cfg.range?.[a.id];
    return {
      ...a,
      names: a.keys.map((k) => findSensor(catalog, k).label).join(", "),
      mode: r ? "Manual" : "Auto",
      min: r?.min ?? 0,
      max: r?.max ?? 10,
      step: r?.step ?? null,
    };
  });
  pop.value.toggle(event);
}
defineExpose({ open });

function check(a) {
  if (a.mode !== "Manual") return "";
  if (!(Number.isFinite(a.min) && Number.isFinite(a.max)) || a.max <= a.min) return "Max must be larger than Min.";
  if (a.step && (a.max - a.min) / a.step > MAX_DIVISIONS) return "Too many grid lines; choose a larger step.";
  return "";
}
function hint(a) {
  if (a.mode !== "Manual") return "Range follows the data.";
  const unit = a.unit ? ` ${a.unit}` : "";
  if (!a.step) return `${a.min} to ${a.max}${unit}, grid chosen automatically.`;
  const n = Math.round((a.max - a.min) / a.step);
  return `${a.min} to ${a.max}${unit}: grid every ${a.step}${unit}, ${n} divisions, ${decimalsOf(a.step)} decimal(s).`;
}
const valid = computed(() => axes.value.every((a) => !check(a)));
function apply() {
  const range = {};
  for (const a of axes.value) if (a.mode === "Manual") range[a.id] = { min: a.min, max: a.max, step: a.step };
  emit("apply", Object.keys(range).length ? range : null);
  pop.value.hide();
}
function allAuto() {
  emit("apply", null);
  pop.value.hide();
}
</script>

<template>
  <Popover ref="pop">
    <div class="rp">
      <div class="rp-title">Y-Axis Range <span>· {{ title }}</span></div>
      <div v-for="a in axes" :key="a.id" class="rp-axis">
        <div class="rp-head">
          <strong>{{ axes.length > 1 ? `${a.side} axis` : "Y axis" }}<template v-if="a.unit"> ({{ a.unit }})</template></strong>
          <small>{{ a.names }}</small>
        </div>
        <SelectButton v-model="a.mode" :options="['Auto', 'Manual']" :allowEmpty="false" size="small" class="rp-mode" />
        <div v-if="a.mode === 'Manual'" class="rp-grid">
          <label>Min</label>
          <InputNumber v-model="a.min" :minFractionDigits="0" :maxFractionDigits="3" size="small" inputClass="rp-num" />
          <label>Max</label>
          <InputNumber v-model="a.max" :minFractionDigits="0" :maxFractionDigits="3" size="small" inputClass="rp-num" />
          <label>Step</label>
          <Dropdown v-model="a.step" :options="stepOptions" optionLabel="label" optionValue="value" class="rp-step" size="small" />
        </div>
        <small class="rp-hint" :class="{ bad: check(a) }">{{ check(a) || hint(a) }}</small>
      </div>
      <div class="rp-actions">
        <Button label="All Auto" text size="small" @click="allAuto" />
        <Button label="Apply" icon="pi pi-check" size="small" :disabled="!valid" @click="apply" />
      </div>
    </div>
  </Popover>
</template>

<style scoped>
.rp { width: 290px; display: flex; flex-direction: column; gap: 0.6rem; }
.rp-title { font-weight: 700; font-size: 0.9rem; }
.rp-title span { font-weight: 500; color: var(--text-muted); }
.rp-axis { display: flex; flex-direction: column; gap: 0.35rem; padding-top: 0.5rem; border-top: 1px solid var(--border-color); }
.rp-head { display: flex; flex-direction: column; }
.rp-head strong { font-size: 0.82rem; }
.rp-head small { color: var(--text-muted); font-size: 0.72rem; }
.rp-grid { display: grid; grid-template-columns: 2.4rem 1fr; gap: 0.3rem 0.5rem; align-items: center; }
.rp-grid label { font-size: 0.78rem; font-weight: 600; }
.rp-grid :deep(.rp-num) { width: 100%; }
.rp-step { width: 100%; }
.rp-hint { font-size: 0.72rem; color: var(--text-muted); }
.rp-hint.bad { color: #dc2626; }
.rp-actions { display: flex; justify-content: flex-end; gap: 0.4rem; }
</style>
