export type StartupStatus={ready:boolean;dark:boolean;canRecover:boolean;message:string};
export type EmergencyResult={dark:boolean;originalArchive:string|null};
export type RecoveryBackup={id:string;kind:'daily'|'migration'|'beforeRestore'|'recoveryOriginal';modified:string;size:number};
export type RecoveryPreview={ticket:number;preview:{source:string;schemaVersion:number;schoolYear:number|null;classes:{name:string;active:number;retired:number}[];groups:number;relations:number;rooms:number;plans:number}};
