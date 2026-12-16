<script setup lang="ts">
import type { AuditEvent } from "./contracts";
import { activityLabel } from "@/lib/activity";
import { formatDateTime, formatRelative } from "@/lib/format";

defineProps<{ event: AuditEvent }>();
/** Older entries store internal identifiers, which mean nothing to whoever reads the log. */
const readable = (subject: string, actor: string) => subject && subject !== actor && !/^[0-9a-f-]{32,}$/i.test(subject) ? subject : "";
</script>

<template>
  <div class="row row--slim">
    <div class="row-main">
      <strong>{{ activityLabel(event.action) }}<template v-if="readable(event.subject, event.actor)">: {{ readable(event.subject, event.actor) }}</template></strong>
      <small>{{ event.actor }}<template v-if="event.device">, {{ event.device }}</template></small>
    </div>
    <time class="small muted" :datetime="event.occurredAt" :title="formatDateTime(event.occurredAt)">{{ formatRelative(event.occurredAt) }}</time>
  </div>
</template>
