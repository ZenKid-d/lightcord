//! permissions.rs — pure function `can(actor, action, scope)` (plan 3.2, 4.2).
//! No DB, no I/O: the whole permission matrix is unit-testable (see tests at bottom).

use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Admin,
    Member,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// Approve/reject applications, reset passwords, view audit.
    ApproveApplication,
    ResetPasswordAnyUser,
    ViewAudit,
    CreateServer,
    DeleteServer,
    TransferOwnership,
    ManageChannels, // create/rename/delete channels
    ManageInvites,  // create/regenerate invites
    ServerSettings, // rename server, icon
    Unban,
    KickMember,
    BanMember,
    ChangeRole,
    EditMessage,
    /// Delete someone else's message. `scope` carries author/dm/server context.
    DeleteOtherMessage,
    ReadChannelContent, // messages, reactions, read-state of a channel
    ReadDmContent,
    WriteMessage,
    React,
    JoinVoice,
    ReadAvatar, // instance-level: any authenticated approved user
    ReadServerIcon, // server member only
    ReadPendingAttachment, // message_id IS NULL: uploader only
    SearchScope, // search inside given scope
}

#[derive(Debug, Clone)]
pub struct Actor {
    pub user_id: Uuid,
    pub is_instance_owner: bool,
    /// Server role when acting inside `scope.server_id`; None = not a member.
    pub server_role: Option<Role>,
    /// Server owner when acting inside `scope.server_id`.
    pub is_server_owner: bool,
    /// DM participant when acting inside `scope.dm_thread_id`.
    pub is_dm_participant: bool,
    pub is_dm_author_of_target: bool,
    pub is_author_of_target: bool,
    /// Target message author != actor (for DeleteOtherMessage).
    pub target_is_others: bool,
    /// Target member role (for kick/ban/change-role decisions), if applicable.
    pub target_member_role: Option<Role>,
    pub target_is_server_owner: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Scope {
    pub server_id: Option<Uuid>,
    pub channel_id: Option<Uuid>,
    pub dm_thread_id: Option<Uuid>,
}

impl Actor {
    pub fn instance_user(user_id: Uuid) -> Self {
        Self {
            user_id,
            is_instance_owner: false,
            server_role: None,
            is_server_owner: false,
            is_dm_participant: false,
            is_dm_author_of_target: false,
            is_author_of_target: false,
            target_is_others: false,
            target_member_role: None,
            target_is_server_owner: false,
        }
    }
    pub fn instance_owner(user_id: Uuid) -> Self {
        Self { is_instance_owner: true, ..Self::instance_user(user_id) }
    }
    pub fn server_member(user_id: Uuid, role: Role, is_owner: bool) -> Self {
        Self {
            server_role: Some(role),
            is_server_owner: is_owner,
            ..Self::instance_user(user_id)
        }
    }
    pub fn is_server_admin(&self) -> bool {
        self.is_server_owner || self.server_role == Some(Role::Admin)
    }
    pub fn is_server_member(&self) -> bool {
        self.server_role.is_some() || self.is_server_owner
    }
}

pub fn can(actor: &Actor, action: Action, _scope: &Scope) -> bool {
    match action {
        Action::ApproveApplication | Action::ResetPasswordAnyUser | Action::ViewAudit => {
            actor.is_instance_owner
        }
        Action::CreateServer => true, // caller guarantees approved user; pending users have no session
        Action::DeleteServer | Action::TransferOwnership => actor.is_server_owner,
        Action::ManageChannels | Action::ManageInvites | Action::ServerSettings | Action::Unban => {
            actor.is_server_admin()
        }
        Action::KickMember | Action::BanMember => {
            if actor.target_is_server_owner {
                return false; // server owner is untouchable
            }
            if actor.is_server_owner {
                return true;
            }
            // Admin may kick admins and members (never the owner, handled above).
            actor.server_role == Some(Role::Admin) && actor.target_member_role.is_some()
        }
        Action::ChangeRole => {
            if actor.target_is_server_owner {
                return false;
            }
            actor.is_server_owner || actor.server_role == Some(Role::Admin)
        }
        Action::EditMessage => actor.is_author_of_target,
        Action::DeleteOtherMessage => {
            if !actor.target_is_others {
                return true; // own message handled by EditMessage-equivalent path
            }
            if _scope.dm_thread_id.is_some() {
                // DM: instance owner delete-only (default (а)); server admins never delete others' DM.
                actor.is_instance_owner
            } else if _scope.server_id.is_some() {
                // Channel: server admin of that server, or instance owner delete-only (default (а)).
                actor.is_server_admin() || actor.is_instance_owner
            } else {
                false
            }
        }
        Action::ReadChannelContent | Action::WriteMessage | Action::React | Action::JoinVoice => {
            actor.is_server_member()
        }
        Action::ReadDmContent => actor.is_dm_participant,
        Action::ReadAvatar => true, // instance membership = authenticated approved session (caller guarantees)
        Action::ReadServerIcon => actor.is_server_member(),
        Action::ReadPendingAttachment => actor.is_author_of_target, // uploader==actor checked by caller via message_id IS NULL
        Action::SearchScope => actor.is_server_member() || actor.is_dm_participant,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn u() -> Uuid { Uuid::new_v4() }
    fn scope() -> Scope { Scope { server_id: Some(Uuid::new_v4()), channel_id: Some(Uuid::new_v4()), dm_thread_id: None } }
    fn dm_scope() -> Scope { Scope { server_id: None, channel_id: None, dm_thread_id: Some(Uuid::new_v4()) } }

    #[test]
    fn instance_owner_only_approves_and_resets() {
        let owner = Actor::instance_owner(u());
        let plain = Actor::instance_user(u());
        assert!(can(&owner, Action::ApproveApplication, &Scope::default()));
        assert!(can(&owner, Action::ResetPasswordAnyUser, &Scope::default()));
        assert!(!can(&plain, Action::ApproveApplication, &Scope::default()));
        assert!(!can(&plain, Action::ResetPasswordAnyUser, &Scope::default()));
    }

    #[test]
    fn admin_kicks_admin_but_not_owner() {
        let mut admin = Actor::server_member(u(), Role::Admin, false);
        admin.target_member_role = Some(Role::Admin);
        assert!(can(&admin, Action::KickMember, &scope()));
        admin.target_is_server_owner = true;
        assert!(!can(&admin, Action::KickMember, &scope()));
        let mut member = Actor::server_member(u(), Role::Member, false);
        member.target_member_role = Some(Role::Member);
        assert!(!can(&member, Action::KickMember, &scope()));
    }

    #[test]
    fn server_owner_kicks_anyone_except_self_owner_flag() {
        let mut owner = Actor::server_member(u(), Role::Admin, true);
        owner.target_member_role = Some(Role::Admin);
        assert!(can(&owner, Action::KickMember, &scope()));
        owner.target_is_server_owner = true;
        assert!(!can(&owner, Action::KickMember, &scope()));
    }

    #[test]
    fn role_change_never_touches_owner() {
        let mut admin = Actor::server_member(u(), Role::Admin, false);
        admin.target_is_server_owner = true;
        assert!(!can(&admin, Action::ChangeRole, &scope()));
        admin.target_is_server_owner = false;
        assert!(can(&admin, Action::ChangeRole, &scope()));
    }

    #[test]
    fn delete_dm_owner_delete_only_admin_never() {
        let mut owner = Actor::instance_owner(u());
        owner.target_is_others = true;
        assert!(can(&owner, Action::DeleteOtherMessage, &dm_scope()));
        let mut admin = Actor::server_member(u(), Role::Admin, false);
        admin.target_is_others = true;
        assert!(!can(&admin, Action::DeleteOtherMessage, &dm_scope()));
    }

    #[test]
    fn delete_channel_admin_and_owner_allowed_member_denied() {
        let mut admin = Actor::server_member(u(), Role::Admin, false);
        admin.target_is_others = true;
        assert!(can(&admin, Action::DeleteOtherMessage, &scope()));
        let mut mem = Actor::server_member(u(), Role::Member, false);
        mem.target_is_others = true;
        assert!(!can(&mem, Action::DeleteOtherMessage, &scope()));
        let mut owner = Actor::instance_owner(u());
        owner.target_is_others = true;
        assert!(can(&owner, Action::DeleteOtherMessage, &scope()));
    }

    #[test]
    fn read_requires_membership() {
        let mem = Actor::server_member(u(), Role::Member, false);
        assert!(can(&mem, Action::ReadChannelContent, &scope()));
        assert!(can(&mem, Action::JoinVoice, &scope()));
        let outsider = Actor::instance_user(u());
        assert!(!can(&outsider, Action::ReadChannelContent, &scope()));
        assert!(!can(&outsider, Action::JoinVoice, &scope()));
        assert!(!can(&outsider, Action::ReadDmContent, &dm_scope()));
        let mut dm = Actor::instance_user(u());
        dm.is_dm_participant = true;
        assert!(can(&dm, Action::ReadDmContent, &dm_scope()));
    }

    #[test]
    fn edit_only_author() {
        let mut a = Actor::instance_user(u());
        a.is_author_of_target = true;
        assert!(can(&a, Action::EditMessage, &scope()));
        let b = Actor::instance_user(u());
        assert!(!can(&b, Action::EditMessage, &scope()));
    }
}
