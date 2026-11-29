#!/usr/bin/env node
/**
 * Ejecutar sólo como administrador autorizado, tras comprobar personalmente
 * identidad del usuario y el ID del expediente heredado. Nunca subir invitaciones
 * ni la clave de firma a GitHub, WhatsApp grupales o la conversación.
 *
 * PowerShell:
 *   $env:TRIPLOGIX_MIGRATION_SIGNING_KEY = '<32 bytes aleatorios base64url>'
 *   node scripts/create-auth-migration-invite.mjs cliente <ID_FIRESTORE> usuario@correo.com
 */
import {issueInvite} from '../server/authMigration/invite.js';
const [role,legacyId,email]=process.argv.slice(2);
if(!role||!legacyId||!email){
  console.error('Uso: node scripts/create-auth-migration-invite.mjs cliente|conductor ID_FIRESTORE correo@example.com');
  process.exitCode=2;
}else{
  try{
    console.log('\nInvitación válida durante 30 minutos (uso único por expediente):\n');
    console.log(issueInvite({role,legacyId,email},process.env.TRIPLOGIX_MIGRATION_SIGNING_KEY));
    console.log('\nCompartir exclusivamente con el titular verificado, por un canal privado.');
  }catch(error){
    console.error('No se pudo generar la invitación:',error.message);
    process.exitCode=1;
  }
}
