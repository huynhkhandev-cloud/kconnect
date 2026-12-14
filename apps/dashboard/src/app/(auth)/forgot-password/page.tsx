import { AuthCardShell } from '@/features/auth/components/AuthCardShell';
import { ForgotPasswordForm } from '@/features/auth/components/ForgotPasswordForm';

export default function ForgotPasswordPage() {
  return (
    <AuthCardShell titleKey="forgotTitle" descriptionKey="forgotDescription">
      <ForgotPasswordForm />
    </AuthCardShell>
  );
}
