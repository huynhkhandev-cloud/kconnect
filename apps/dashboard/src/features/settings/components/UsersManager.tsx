'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { USER_ROLES, type UserResponse, type UserRole } from '@kconnect/shared';
import { Plus, ShieldOff, SlidersHorizontal, UserCheck, Users } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorBanner,
  Input,
  Select,
  Skeleton,
  useToastContext,
} from '@/components/ui';
import { Can } from '@/features/auth/components/Can';
import { ApiClientError } from '@/lib/http/api.client';
import { createUser, disableUser, enableUser, listUsers, updateUser } from '../api/settings.api';

export function UsersManager() {
  const queryClient = useQueryClient();
  const { pushToast } = useToastContext();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<UserRole>('agent');
  const [editingSkillsUser, setEditingSkillsUser] = useState<UserResponse | null>(null);
  const [skillsInput, setSkillsInput] = useState('');
  const [languagesInput, setLanguagesInput] = useState('');

  const {
    data: users = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ['admin-users'],
    queryFn: listUsers,
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['admin-users'] });

  const inviteMutation = useMutation({
    mutationFn: () => createUser({ email: email.trim(), full_name: fullName.trim(), role }),
    onSuccess: () => {
      setInviteOpen(false);
      setEmail('');
      setFullName('');
      setRole('agent');
      pushToast({ tone: 'success', title: 'Invitation sent' });
      invalidate();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Invite failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to create user',
      });
    },
  });

  const roleMutation = useMutation({
    mutationFn: ({ id, nextRole }: { id: string; nextRole: UserRole }) =>
      updateUser(id, { role: nextRole }),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Role updated' });
      invalidate();
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, disable }: { id: string; disable: boolean }) =>
      disable ? disableUser(id) : enableUser(id),
    onSuccess: () => {
      pushToast({ tone: 'success', title: 'Account status updated' });
      invalidate();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Action failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to update user',
      });
    },
  });

  const skillsMutation = useMutation({
    mutationFn: ({
      id,
      skills,
      languages,
    }: {
      id: string;
      skills: string[];
      languages: string[];
    }) => updateUser(id, { skills, languages }),
    onSuccess: () => {
      setEditingSkillsUser(null);
      pushToast({ tone: 'success', title: 'Agent skills & languages updated' });
      invalidate();
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Update failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to save skills',
      });
    },
  });

  const openSkillsEditor = (u: UserResponse) => {
    setEditingSkillsUser(u);
    setSkillsInput(u.skills.join(', '));
    setLanguagesInput(u.languages.join(', '));
  };

  const handleSaveSkills = (e: FormEvent) => {
    e.preventDefault();
    if (!editingSkillsUser) return;
    const skills = Array.from(
      new Set(
        skillsInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );
    const languages = Array.from(
      new Set(
        languagesInput
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter((s) => s.length >= 2),
      ),
    );
    skillsMutation.mutate({ id: editingSkillsUser.id, skills, languages });
  };

  const handleInviteSubmit = (e: FormEvent) => {
    e.preventDefault();
    inviteMutation.mutate();
  };

  return (
    <Can
      permission="users:manage"
      fallback={<ErrorBanner message="Only administrators can manage user accounts." />}
    >
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-[var(--color-ink)]">Users &amp; Roles</h1>
            <p className="text-sm text-[var(--color-ink-muted)]">
              Invite teammates, assign roles, and disable inactive accounts.
            </p>
          </div>
          <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setInviteOpen(true)}>
            Invite user
          </Button>
        </div>

        {error ? (
          <ErrorBanner message="Failed to load users" />
        ) : isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : users.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No users yet"
            description="Invite your first support agent to get started."
          />
        ) : (
          <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-xs text-[var(--color-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium">Email</th>
                  <th className="px-4 py-2.5 font-medium">Role</th>
                  <th className="px-4 py-2.5 font-medium">Skills &amp; Languages</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-2.5 font-medium text-[var(--color-ink)]">
                      {u.full_name}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--color-ink-secondary)]">{u.email}</td>
                    <td className="px-4 py-2.5">
                      <Select
                        ariaLabel={`Role for ${u.full_name}`}
                        value={u.role}
                        onValueChange={(v) =>
                          roleMutation.mutate({ id: u.id, nextRole: v as UserRole })
                        }
                        options={USER_ROLES.map((r) => ({ value: r, label: r }))}
                        className="w-28 text-xs"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {u.skills.map((skill) => (
                          <Badge key={`sk-${skill}`} tone="info">
                            {skill}
                          </Badge>
                        ))}
                        {u.languages.map((lang) => (
                          <Badge key={`lg-${lang}`} tone="neutral">
                            {lang.toUpperCase()}
                          </Badge>
                        ))}
                        {u.skills.length === 0 && u.languages.length === 0 && (
                          <span className="text-xs text-[var(--color-ink-muted)]">—</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        tone={
                          u.status === 'active'
                            ? 'success'
                            : u.status === 'disabled'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {u.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          leftIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
                          onClick={() => openSkillsEditor(u)}
                        >
                          Skills
                        </Button>
                        {u.status === 'disabled' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            leftIcon={<UserCheck className="h-3.5 w-3.5" />}
                            onClick={() =>
                              toggleStatusMutation.mutate({ id: u.id, disable: false })
                            }
                          >
                            Enable
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            leftIcon={<ShieldOff className="h-3.5 w-3.5" />}
                            onClick={() => toggleStatusMutation.mutate({ id: u.id, disable: true })}
                          >
                            Disable
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Dialog open={inviteOpen} onOpenChange={setInviteOpen} title="Invite teammate">
          <form onSubmit={handleInviteSubmit} className="space-y-3">
            <Input
              label="Full name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
            <Input
              label="Work email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Select
              label="Role"
              value={role}
              onValueChange={(v) => setRole(v as UserRole)}
              options={USER_ROLES.map((r) => ({ value: r, label: r }))}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" type="button" onClick={() => setInviteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={inviteMutation.isPending}>
                Send invite
              </Button>
            </div>
          </form>
        </Dialog>
        <Dialog
          open={Boolean(editingSkillsUser)}
          onOpenChange={(open) => {
            if (!open) setEditingSkillsUser(null);
          }}
          title={`Skills & Languages — ${editingSkillsUser?.full_name ?? ''}`}
        >
          <form onSubmit={handleSaveSkills} className="space-y-3">
            <Input
              label="Skills (comma-separated)"
              placeholder="billing, refunds, technical"
              value={skillsInput}
              onChange={(e) => setSkillsInput(e.target.value)}
            />
            <Input
              label="Languages (comma-separated ISO codes)"
              placeholder="vi, en, ja"
              value={languagesInput}
              onChange={(e) => setLanguagesInput(e.target.value)}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" type="button" onClick={() => setEditingSkillsUser(null)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={skillsMutation.isPending}>
                Save skills
              </Button>
            </div>
          </form>
        </Dialog>
      </div>
    </Can>
  );
}
