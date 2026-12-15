<template>
  <v-app-bar flat>
    <v-toolbar-items>
      <v-btn
        variant="text"
        href="/processings/processings"
      >
        Traitements
      </v-btn>
      <v-btn
        variant="text"
        target="_blank"
        href="/simple-directory"
        color="primary"
      >
        Simple Directory
      </v-btn>
      <v-btn
        variant="text"
        target="_blank"
        href="/data-fair"
        color="primary"
      >
        Data Fair
      </v-btn>
    </v-toolbar-items>
    <v-spacer />
    <df-personal-menu />
  </v-app-bar>
</template>
