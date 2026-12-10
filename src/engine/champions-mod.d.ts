// The Champions subpath exports JavaScript without exposing its declaration file.
declare module '@pkmn/mods/champions' {
  const champions: import('@pkmn/sim').ModData;
  export = champions;
}
