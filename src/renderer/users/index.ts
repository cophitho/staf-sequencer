// Users lane renderer registrations (Task 52): the User Manager window and the Login/Logout command.
import { registerCommand, registerPanel } from '../panels/registry';
import { openLoginDialog } from './LoginDialog';
import { startUsersMirror, useUsers } from './store';
import { UserManagerWindow } from './UserManagerWindow';

startUsersMirror();

registerPanel({ id: 'users.manager', title: 'User Manager', area: 'window', mode: 'both', component: UserManagerWindow, order: 70 });

registerCommand('file.loginLogout', async () => {
  if (useUsers.getState().state?.user) await window.sq.users.logout();
  openLoginDialog();
});
registerCommand('file.logout', async () => { await window.sq.users.logout(); });

/**
 * Login On Start (Station Options > User Manager). The editor shell calls this once its layout is up; it is
 * not run on import so a modal never covers another lane's window during their tests.
 */
export async function maybeLoginOnStart(): Promise<void> {
  const s = await window.sq?.users?.state();
  if (s && s.options.loginOnStart && !s.user) openLoginDialog();
}

export { canNow, commandAllowed, useUsers } from './store';
