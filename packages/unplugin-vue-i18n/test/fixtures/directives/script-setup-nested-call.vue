<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

function useTitle() {
  const { t } = useI18n()
  return computed(() => t('hello'))
}

const title = useTitle()
</script>

<template>
  <h1 v-t="'hello'"></h1>
  <p>{{ title }}</p>
</template>
