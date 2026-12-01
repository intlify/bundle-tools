<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

/**
 * A comment between two statements
 */
enum Size {
  Small,
  Large
}

interface Props {
  size?: Size
  format(value: number): string
}

// another comment
type Formatter = (value: number) => string

function identity<T>(value: T): T {
  return value
}

const count = ref<number>(identity(0))
const { t: translation } = useI18n()
</script>

<template>
  <h1 v-t="'hello'"></h1>
  <p>{{ count }} {{ translation('hello') }}</p>
</template>
