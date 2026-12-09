<template>
  <v-container
    v-if="processing"
    data-iframe-height
  >
    <v-alert
      v-if="pluginBroken"
      type="error"
      variant="tonal"
      class="mb-4"
      :title="t('pluginUnavailableTitle')"
    >
      {{ t('pluginUnavailableBody') }}
      <br>
      <code>{{ processing?.plugin }}</code>
    </v-alert>
    <v-alert
      v-else-if="plugin?.deprecated"
      type="warning"
      variant="tonal"
      class="mb-4"
      :title="t('pluginDeprecatedTitle')"
    >
      {{ t('pluginDeprecatedBody') }}
    </v-alert>
    <h2 class="text-headline-small">
      {{ t('processingTitle', { title: processing.title }) }}
    </h2>
    <v-defaults-provider
      :defaults="{
        global: {
          hideDetails: 'auto'
        },
        VAutocomplete: {
          persistentPlaceholder: true,
          placeholder: t('search')
        },
        VNumberInput: {
          inset: true
        }
      }"
    >
      <v-form
        v-model="valid"
        autocomplete="off"
      >
        <vjsf
          v-if="processingSchema && !pluginBroken"
          v-model="editProcessing"
          :schema="processingSchema"
          :options="vjsfOptions"
          @update:model-value="onEditUpdate"
        >
          <template #activity>
            <processing-activity
              :processing="{ ...processing, ...editProcessing }"
              :plugin-title="localizedText(plugin?.title, locale) ?? plugin?.name"
            />
          </template>
          <template #scheduling-summary="{ node }">
            {{ t(`frequency.${node.data.type}`) }}
            {{ cronstrue.toString(toCRON(node.data), { locale: session.lang.value }) }}
            {{ timezoneLabel(node.data.timeZone) }}
          </template>
        </vjsf>

        <!-- VJSF Skeleton Loader -->
        <div v-else-if="pluginFetchPending && !pluginBroken">
          <v-row class="mb-4">
            <v-col md="8">
              <v-skeleton-loader type="heading, text, text" />
            </v-col>
            <v-col md="4">
              <v-skeleton-loader type="list-item-avatar, list-item-avatar-two-line" />
            </v-col>
          </v-row>
          <v-skeleton-loader type="heading, text@2" />
        </div>
      </v-form>
    </v-defaults-provider>
    <processing-runs
      ref="runs"
      :can-exec="canExecProcessing"
      :processing="processing"
      class="mt-4"
    />

    <navigation-right v-if="processing">
      <processing-actions
        :processing="processing"
        :processing-schema="processingSchema"
        :can-admin="canAdminProcessing"
        :can-exec="canExecProcessing"
        :has-diff="hasDiff"
        :valid="valid"
        :saving="save.loading.value"
        :documentation="plugin?.documentation"
        :plugin-broken="pluginBroken"
        @save="save.execute()"
        @cancel="resetEdit"
        @triggered="runs && runs.refresh()"
      />
    </navigation-right>
  </v-container>
</template>

<script setup lang="ts">
import type { Processing } from '#api/types'

import cronstrue from 'cronstrue'
import 'cronstrue/locales/en'
import 'cronstrue/locales/fr'

import type { RegistryArtefact } from '~/composables/use-plugin-fetch'

import useFetch from '@data-fair/lib-vue/fetch.js'
import { resolvedSchema as contractProcessing } from '#api/types/processing/index.ts'
import timeZones from 'timezones.json'
import Vjsf, { type Options as VjsfOptions } from '@koumoul/vjsf'
import { v2compat } from '@koumoul/vjsf/compat/v2'
import { toCRON } from '@data-fair/processings-shared/runs.ts'
import NavigationRight from '@data-fair/lib-vuetify/navigation-right.vue'
import clone from '@data-fair/lib-utils/clone.js'
import equal from 'fast-deep-equal'

const { t, locale } = useI18n()
const route = useRoute<'/processings/[id]/'>()
const session = useSession()

const processingId = route.params.id
const utcs: string[] = []
for (const tz of timeZones) {
  for (const utc of tz.utc) {
    if (!utcs.includes(utc)) utcs.push(utc)
  }
}

const valid = ref(false)
const editProcessing: Ref<Processing | null> = ref(null)
// snapshot of the last saved state, as normalized by vjsf (readOnly and
// additional properties removed), null until vjsf emitted it
const savedEdit: Ref<Processing | null> = ref(null)
const processing: Ref<Processing | null> = ref(null)
const runs: Ref<Record<string, any>> = ref([])

/*
  Fetch initial data
*/

onMounted(async () => {
  await fetchProcessing()
  setBreadcrumbs([{
    text: t('processings'),
    to: '/processings'
  }, {
    text: processing.value?.title || ''
  }])
})

async function fetchProcessing () {
  processing.value = await $fetch(`/processings/${processingId}`)
  // preserve unsaved edits on server-side refreshes
  if (processing.value && !hasDiff.value) {
    savedEdit.value = null
    editProcessing.value = { ...processing.value }
  }
}

/*
  Plugin metadata + config schema fetches.

  Both kick off in parallel as soon as `processing` resolves — useFetch
  watches its reactive URL and waits while it's null.

  - pluginBroken: 404 (deleted) or 403 (access revoked) on the artefact.
    Surfaces the banner and suppresses the form.
  - configSchema null: legitimate "this plugin ships no schema" — distinct
    from a registry error and does NOT trigger the banner.

  Plugin metadata now flows through the processings API
  (`/processings/:id/plugin`) rather than a direct same-origin `/registry`
  call: the API gates on the caller's processing permission, then fetches the
  artefact as the owner. This lets individually-permitted viewers see the
  plugin without their own registry grant.
*/
const pluginFetch = useFetch<RegistryArtefact>(
  computed(() => processing.value?.plugin
    ? `${$apiPath}/processings/${processingId}/plugin`
    : null),
  { notifError: false }
)
const plugin = computed(() => pluginFetch.data.value)
const pluginBroken = computed(() => {
  const status = pluginFetch.error.value?.statusCode
  return status === 404 || status === 403
})

const configSchemaFetch = useFetch<Record<string, unknown>>(
  computed(() => processing.value?.plugin
    ? `${$apiPath}/processings/${processingId}/plugin-config-schema`
    : null),
  // We handle notifications ourselves below — useFetch's built-in toast
  // would also fire on the legitimate "plugin ships no schema" 404.
  { notifError: false }
)
const { sendUiNotif } = useUiNotif()
watch(() => configSchemaFetch.error.value, (err) => {
  if (!err) return
  const status = err.statusCode ?? err.status
  if (status === 404) return // legitimate "plugin ships no schema"
  sendUiNotif({ msg: t('configSchemaFetchError'), error: err })
})
const configSchema = computed<Record<string, unknown> | null>(() => {
  const err = configSchemaFetch.error.value
  // The endpoint returns 404 to mean "this plugin doesn't ship a schema"; we
  // collapse that to null so the page degrades gracefully (no form, no
  // banner). Other errors are left to surface through the data binding.
  if (err && (err.statusCode === 404 || err.status === 404)) return null
  return configSchemaFetch.data.value
})

const pluginFetchPending = computed(() =>
  pluginFetch.loading.value || configSchemaFetch.loading.value
)

/*
  Permissions
*/

const canAdminProcessing = computed(() => {
  if (!processing.value) return false
  return processing.value.userProfile === 'admin'
})
const canExecProcessing = computed(() => {
  if (!processing.value) return false
  return ['admin', 'exec'].includes(processing.value.userProfile || '')
})

/*
  Preparation for the vjsf form
*/

const processingSchema = computed(() => {
  if (!plugin.value || !processing.value) return
  const pluginConfigSchema = configSchema.value as any
  if (!pluginConfigSchema) return
  const schema = JSON.parse(JSON.stringify(contractProcessing))
  schema.properties.config = {
    ...v2compat(pluginConfigSchema),
    title: t('pluginTitle', { title: localizedText(plugin.value.title, locale.value) ?? plugin.value.name })
  }

  // merge processingConfigSchema $defs and definitions into the global Processing schema
  if (pluginConfigSchema.$defs) {
    schema.$defs = { ...schema.$defs, ...pluginConfigSchema.$defs }
    delete schema.properties.config.$defs
  }
  if (pluginConfigSchema.definitions) {
    schema.definitions = { ...schema.definitions, ...pluginConfigSchema.definitions }
    delete schema.properties.config.definitions
  }
  delete schema.properties.config.$id

  // remove readOnly properties for debug if in admin mode
  if (session.state.user?.adminMode) delete schema.properties.debug?.readOnly

  // remove configs for non-admin users
  if (!canAdminProcessing.value) {
    delete schema.layout
    delete schema.title
    delete schema.properties.title
    delete schema.properties.permissions
    delete schema.properties.config
    delete schema.required
    if (!processing.value.scheduling?.length) delete schema.properties.scheduling
  } else {
    schema.required = ['title', 'scheduling', 'config', 'permissions']
    schema.properties.config.required = schema.properties.config.required?.filter((s: any) => s !== 'datasetMode')
  }

  return schema
})

const vjsfOptions = computed<VjsfOptions>(() => ({
  context: {
    owner: processing.value?.owner,
    // ownerFilter: runtimeConfig.public.dataFairAdminMode ? `owner=${ownerFilter.value}` : '',
    ownerFilter: `owner=${processing.value?.owner.type}:${processing.value?.owner.id}${processing.value?.owner.department ? ':' + processing.value?.owner.department : ''}`,
    dataFairUrl: window.location.origin + $sitePath + '/data-fair',
    directoryUrl: window.location.origin + $sitePath + '/simple-directory',
    utcs
  },
  density: 'comfortable',
  initialValidation: 'always',
  readOnly: !canAdminProcessing.value,
  readOnlyPropertiesMode: 'remove',
  removeAdditional: true,
  titleDepth: 3,
  locale: session.lang.value,
  updateOn: 'blur',
  validateOn: 'blur',
  xI18n: true
}))

/*
  Explicit save: edits are kept locally until the user clicks save
*/

// vjsf always emits once after the model is set, because of removed
// readOnly/additional properties: that first emit is our saved reference
const onEditUpdate = () => {
  if (!savedEdit.value) savedEdit.value = clone(editProcessing.value)
}

const hasDiff = computed(() => {
  if (!savedEdit.value || !editProcessing.value) return false
  return !equal(editProcessing.value, savedEdit.value)
})

const resetEdit = () => {
  if (savedEdit.value) editProcessing.value = clone(savedEdit.value)
}

useLeaveGuard(hasDiff, { locale: session.lang })

const save = useAsyncAction(
  async () => {
    if (!canAdminProcessing.value || !hasDiff.value) return
    // TODO: some problem in vjsf makes it necessary to wait when adding a permission for validity to be correct
    await new Promise(resolve => setTimeout(resolve, 1))
    if (!valid.value) return

    const edit: Record<string, any> = editProcessing.value!
    // a part missing from the stored processing is sent too: vjsf fills it with defaults (a config never saved)
    const stored: Record<string, any> = processing.value ?? {}
    const changedKeys = Object.keys(edit).filter(key => stored[key] === undefined || !equal(edit[key], savedEdit.value?.[key as keyof Processing]))
    await $fetch(`/processings/${processingId}`, {
      method: 'PATCH',
      body: Object.fromEntries(changedKeys.map(key => [key, edit[key]]))
    })

    if (processing.value) Object.assign(processing.value, editProcessing.value)
    savedEdit.value = clone(editProcessing.value)
  },
  {
    success: t('updateSuccess'),
    error: t('updateError'),
  }
)

/*
  A patch can be triggered server side
*/
const patchConfigWSChannel = `processings/${processingId}/patch-config`
const ws = useWS('/processings/api/')
const onPatchConfig = ({ patch }: { patch: Record<string, unknown> }) => {
  // the reference and the edit take what the run patched, except a key being edited
  if (hasDiff.value && savedEdit.value?.config && editProcessing.value?.config) {
    const saved: Record<string, unknown> = { ...savedEdit.value.config }
    const edited: Record<string, unknown> = { ...editProcessing.value.config }
    for (const [key, value] of Object.entries(patch)) {
      const targets = equal(edited[key], saved[key]) ? [saved, edited] : [saved]
      for (const target of targets) {
        if (value === null || value === undefined) delete target[key]
        else target[key] = value
      }
    }
    savedEdit.value = { ...savedEdit.value, config: saved }
    editProcessing.value = { ...editProcessing.value, config: edited }
  }
  fetchProcessing()
}
onMounted(() => {
  ws?.subscribe(patchConfigWSChannel, onPatchConfig)
})
onUnmounted(() => {
  ws?.unsubscribe(patchConfigWSChannel, onPatchConfig)
})

const timezoneLabel = (timeZone?: string) => {
  if (timeZone === 'Europe/Paris') return ''
  return ' — ' + t('timezone') + ' ' + (timeZone || 'UTC')
}

</script>

<i18n lang="yaml">
  en:
    frequency:
      annual: Every year,
      daily: Every day,
      hours: ''
      monthly: Every month,
      weekly: Every week,
    processings: Processings
    processingTitle: 'Processing {title}'
    search: 'Search...'
    timezone: 'Timezone:'
    updateError: Error while updating the processing
    updateSuccess: Processing saved!
    pluginTitle: 'Plugin {title}'
    pluginUnavailableTitle: Plugin unavailable
    pluginUnavailableBody: This processing's plugin has been removed or its access revoked. You can no longer edit or run this processing, but you can still view its run history and delete it.
    pluginDeprecatedTitle: Deprecated plugin
    pluginDeprecatedBody: This processing still runs and can still be edited, but no new processing can be created from its plugin. Plan to move to another plugin.
    configSchemaFetchError: Failed to load the plugin's configuration schema

  fr:
    frequency:
      annual: Tous les ans,
      daily: Tous les jours,
      hours: ''
      monthly: Tous les mois,
      weekly: Toutes les semaines,
    processings: Traitements
    processingTitle: 'Traitement {title}'
    search: 'Rechercher...'
    timezone: 'Fuseau horaire :'
    updateError: Erreur lors de la mise à jour du traitement
    updateSuccess: Traitement enregistré !
    pluginTitle: 'Plugin {title}'
    pluginUnavailableTitle: Plugin indisponible
    pluginUnavailableBody: Le plugin de ce traitement a été supprimé ou son accès retiré. Vous ne pouvez plus modifier ni exécuter ce traitement, mais vous pouvez consulter son historique et le supprimer.
    pluginDeprecatedTitle: Plugin déprécié
    pluginDeprecatedBody: Ce traitement fonctionne toujours et reste modifiable, mais son plugin ne permet plus de créer de nouveau traitement. Prévoyez de passer à un autre plugin.
    configSchemaFetchError: Échec du chargement du schéma de configuration du plugin

</i18n>

<style scoped>
</style>
