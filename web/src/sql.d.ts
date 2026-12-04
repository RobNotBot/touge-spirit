/** El esquema SQL se importa como texto (angular.json → loader) para la demo de desarrollo. */
declare module '*.sql' {
  const sql: string;
  export default sql;
}
