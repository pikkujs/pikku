/**
 * The time a collection write stamps on a MySQL date column: the database's own
 * clock, in UTC. An ISO 8601 string ending in `Z` is not a form MySQL documents,
 * and under strict mode (the 8.4 default) it can be refused. One statement reads
 * the clock once, so a create's two dates are the same instant.
 */
export const mysqlCollectionStamp = 'sql`utc_timestamp(3)`'
