<template>
  <v-container
    style="min-height:500px"
    class="pa-0"
    data-iframe-height
    fluid
  >
    <v-stepper
      v-model="step"
      style="background-color: transparent"
      flat
    >
      <v-stepper-header>
        <v-stepper-item
          :title="t('selectPluginType')"
          :color="step === '1' ? 'primary' : ''"
          :complete="!!newProcessing.plugin"
          value="1"
          editable
        />
        <v-divider />
        <v-stepper-item
          :title="t('information')"
          :color="step === '2' ? 'primary' : ''"
          :editable="!!newProcessing.plugin"
          value="2"
        />
      </v-stepper-header>

      <v-stepper-window class="mt-2">
        <v-stepper-window-item value="1">
          <v-text-field
            v-model="search"
            :label="t('searchPlugin')"
            :prepend-inner-icon="mdiMagnify"
            density="compact"
            variant="outlined"
            class="my-4"
            clearable
          />
          <div
            v-for="group in orderedGroups"
            :key="group"
            class="mb-4"
          >
            <template v-if="groupedArtefacts[group]?.length">
              <h3 class="text-headline-small mb-2">
                {{ group }}
              </h3>
              <v-row class="d-flex align-stretch">
                <v-col
                  v-for="artefact in groupedArtefacts[group]"
                  :key="artefact._id"
                  md="3"
                  sm="4"
                  cols="12"
                >
                  <v-card
                    :color="isPicked(artefact) ? 'primary' : ''"
                    class="h-100"
                    @click="pickPlugin(artefact)"
                  >
                    <template #title>
                      <span
                        :title="artefactDisplayName(artefact)"
                        :class="!isPicked(artefact) ? 'text-primary' : ''"
                      >
                        {{ artefactDisplayName(artefact) }}
                      </span>
                    </template>
                    <template
                      v-if="artefact.thumbnail"
                      #prepend
                    >
                      <v-avatar
                        :image="`/registry/api/v1/thumbnails/${artefact.thumbnail.id}/data`"
                        size="32"
                      />
                    </template>
                    <v-card-text>{{ artefactDisplayDescription(artefact) }}</v-card-text>
                  </v-card>
                </v-col>
              </v-row>
            </template>
          </div>
          <v-alert
            v-if="registryPlugins.error.value"
            :text="getErrorMsg(registryPlugins.error.value)"
            class="mt-4"
            color="error"
            variant="outlined"
          />
          <v-alert
            v-else-if="!filteredArtefacts.length && !installedPluginsLoading"
            type="info"
            variant="tonal"
            class="mt-4"
          >
            {{ search ? t('noMatch') : t('noPlugins') }}
          </v-alert>
        </v-stepper-window-item>
        <v-stepper-window-item value="2">
          <v-text-field
            v-model="newProcessing.title"
            :label="t('title')"
          />
          <df-owner-pick
            v-model="newProcessing.owner"
            v-model:ready="ownersReady"
          />
        </v-stepper-window-item>
      </v-stepper-window>

      <v-stepper-actions
        v-if="step !== '1'"
        :prev-text="t('previous')"
        @click:prev="step = '1'"
      >
        <template #next>
          <v-btn
            :disabled="!ownersReady || !newProcessing.title || !newProcessing.plugin"
            :loading="createProcessing.loading.value"
            color="primary"
            variant="flat"
            @click="createProcessing.execute()"
          >
            {{ t('create') }}
          </v-btn>
        </template>
      </v-stepper-actions>
    </v-stepper>
  </v-container>
</template>

<i18n lang="yaml">
  en:
    authRequired: Authentication required
    selectPluginType: Plugin selection
    information: Information
    title: Title
    previous: Previous
    create: Create
    noPermission: You do not have permission to create a processing
    searchPlugin: Search for a plugin
    noPlugins: No plugins are available for your account.
    noMatch: No plugin matches your search.
    createSuccess: Processing created!
    createError: Error while creating processing
    processings: Processings
    createProcessing: Create a processing
    otherGroup: Other

  fr:
    authRequired: Authentification nécessaire
    selectPluginType: Sélection du plugin
    information: Informations
    title: Titre
    previous: Précédent
    create: Créer
    noPermission: Vous n'avez pas les droits pour créer un traitement
    searchPlugin: Rechercher un plugin
    noPlugins: Aucun plugin n'est disponible pour votre compte.
    noMatch: Aucun plugin ne correspond à votre recherche.
    createSuccess: Traitement créé !
    createError: Erreur lors de la création du traitement
    processings: Traitements
    createProcessing: Créer un traitement
    otherGroup: Autres

</i18n>

<script setup lang="ts">
import { getErrorMsg } from '@data-fair/lib-vue/ui-notif.js'

// Subset of registry's Artefact shape that the picker actually uses. Kept
// inline to avoid importing the registry types into processings. The
// artefact `_id` is the registry artefact id, stored directly as
// `processing.plugin`.
type RegistryArtefact = {
  _id: string
  name: string
  format?: 'npm' | 'file'
  category: string
  title?: { fr?: string, en?: string }
  description?: { fr?: string, en?: string }
  group?: { fr?: string, en?: string }
  thumbnail?: { id: string, width: number, height: number }
}

const pluginForArtefact = (a: RegistryArtefact): string => a._id

type NewProcessing = {
  title?: string
  owner?: { type: 'user' | 'organization', id: string, department?: string }
  plugin?: string
}

const { t, locale } = useI18n()
const session = useSessionAuthenticated(() => new Error(t('authRequired')))
const router = useRouter()

/*
  Permissions
*/
const owners = useStringsArraySearchParam('owner')
const owner = computed(() => {
  if (owners.value && owners.value.length) {
    const parts = owners.value[0].split(':')
    return { type: parts[0], id: parts[1] } as { type: 'user' | 'organization', id: string, department?: string }
  } else {
    return session.state.account
  }
})
const ownerRole = computed(() => {
  const user = session.state.user
  if (owner.value.type === 'user') {
    if (owner.value.id === user.id) return 'admin'
    else return 'anonymous'
  }
  const userOrg = user.organizations.find(o => {
    if (o.id !== owner.value.id) return false
    if (!o.department) return true
    if (o.department === owner.value.department) return true
    return false
  })
  return userOrg ? userOrg.role : 'anonymous'
})
const canAdmin = computed(() => ownerRole.value === 'admin' || !!session.state.user?.adminMode)
if (!canAdmin.value) throw new Error(t('noPermission'))

// The registry's processing plugins the session's account can see, every page of them (use-registry-plugins.ts).
// A deprecated plugin still runs its processings but is not offered for a new one.
const registryPlugins = useRegistryPlugins()
const installedPlugins = computed(() => (registryPlugins.plugins.value ?? []).filter(a => !a.deprecated))
const installedPluginsLoading = computed(() => !registryPlugins.plugins.value && !registryPlugins.error.value)

const search = ref('')
const filteredArtefacts = computed(() => {
  const q = search.value?.trim().toLowerCase()
  if (!q) return installedPlugins.value
  return installedPlugins.value.filter(a =>
    a.name.toLowerCase().includes(q) ||
    artefactDisplayName(a).toLowerCase().includes(q) ||
    (artefactDisplayDescription(a) ?? '').toLowerCase().includes(q)
  )
})

const artefactDisplayName = (a: RegistryArtefact) =>
  localizedText(a.title, locale.value) ?? a.name
const artefactDisplayDescription = (a: RegistryArtefact) =>
  localizedText(a.description, locale.value) ?? ''
const artefactGroup = (a: RegistryArtefact) =>
  localizedText(a.group, locale.value) ?? t('otherGroup')

// Configured groups define the leading display order. Any registry group not
// listed in the config is appended (alphabetically) after the configured ones,
// just before the trailing fallback bucket — so plugins are never hidden simply
// because their group is unconfigured. Empty buckets are hidden by the template.
const orderedGroups = computed(() => {
  const configured = $uiConfig.pluginCategories
  const otherGroup = t('otherGroup')
  const extra = [...new Set(filteredArtefacts.value.map(artefactGroup))]
    .filter(group => group !== otherGroup && !configured.includes(group))
    .sort((a, b) => a.localeCompare(b))
  return [...configured, ...extra, otherGroup]
})
const groupedArtefacts = computed(() => {
  const buckets: Record<string, RegistryArtefact[]> = {}
  for (const group of orderedGroups.value) buckets[group] = []
  for (const artefact of filteredArtefacts.value) {
    const group = artefactGroup(artefact)
    if (!buckets[group]) buckets[group] = []
    buckets[group].push(artefact)
  }
  return buckets
})

const step = ref('1')
const showCreateMenu = ref(false)
const newProcessing = ref<NewProcessing>({})
const ownersReady = ref(false)

const pickPlugin = (artefact: RegistryArtefact) => {
  newProcessing.value.plugin = pluginForArtefact(artefact)
  step.value = '2'
}
const isPicked = (artefact: RegistryArtefact) =>
  newProcessing.value.plugin !== undefined &&
  newProcessing.value.plugin === pluginForArtefact(artefact)

const createProcessing = useAsyncAction(
  async () => {
    const processing = await $fetch('/processings', {
      method: 'POST',
      body: JSON.stringify(newProcessing.value)
    })

    await router.replace({ path: `/processings/${processing._id}` })
    showCreateMenu.value = false
  },
  {
    success: t('createSuccess'),
    error: t('createError')
  }
)

onMounted(() => {
  setBreadcrumbs([{
    text: t('processings'),
    to: '/processings'
  }, {
    text: t('createProcessing')
  }])
})

</script>

<style scoped>
</style>
