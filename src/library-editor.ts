import { normalizeBuildForSave, normalizeRecordName, stats, type Build, type Party, type Sample } from './builds.ts';

function equalList<T>(left: T[], right: T[], equal: (a: T, b: T) => boolean = Object.is) {
  return left.length === right.length && left.every((value, index) => equal(value, right[index]));
}

function sameBuild(a: Build, b: Build) {
  return a.formId === b.formId && a.abilityId === b.abilityId && a.natureId === b.natureId && a.itemId === b.itemId
    && stats.every(stat => Object.is(a.statPoints[stat], b.statPoints[stat]))
    && equalList(a.moveIds, b.moveIds);
}

export function sameSampleInput(a: Sample, b: Sample) {
  return normalizeRecordName(a.name) === normalizeRecordName(b.name)
    && sameBuild(normalizeBuildForSave(a.build), normalizeBuildForSave(b.build));
}

export function samePartyInput(a: Party, b: Party) {
  return normalizeRecordName(a.name) === normalizeRecordName(b.name)
    && equalList(a.slots, b.slots, (left, right) =>
      left.id === right.id && left.sourceSampleId === right.sourceSampleId && left.sourceRevision === right.sourceRevision
      && left.sourceDataVersion === right.sourceDataVersion && left.name === right.name && sameBuild(left.build, right.build)
      && left.labels.form === right.labels.form && left.labels.ability === right.labels.ability
      && left.labels.nature === right.labels.nature && left.labels.item === right.labels.item
      && equalList(left.labels.moves, right.labels.moves));
}

export function editorCopies<T>(record: T) {
  return { draft: structuredClone(record), baseline: structuredClone(record) };
}

export function createEditorOperations() {
  let context = Symbol();
  let active: symbol | undefined;
  return {
    openContext() {
      context = Symbol();
      active = undefined;
    },
    begin() {
      if (active) return undefined;
      const owner = context;
      const operation = Symbol();
      active = operation;
      const isCurrent = () => context === owner && active === operation;
      return {
        isCurrent,
        finish() {
          if (!isCurrent()) return false;
          active = undefined;
          return true;
        },
      };
    },
  };
}
