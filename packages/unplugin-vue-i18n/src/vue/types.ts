export type TranslationDirectiveResolveIndetifier = {
  type: 'identifier' | 'object'
  key: string
  style?: 'script-setup' | 'setup-hook'
  // from `<script setup>`, whose template sees only the bindings of the script
  scriptSetup?: boolean
}
