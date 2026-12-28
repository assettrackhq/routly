// Asking a camera's card for a chosen window; a direct link without sd.request sees why.
import { useLocalSearchParams } from 'expo-router';
import { RequireAction } from '@/flows/access';
import { PullRequestForm } from '@/media/PullRequestForm';

export default function PullRequestScreen() {
  const { unit } = useLocalSearchParams<{ unit?: string }>();
  return (
    <RequireAction action="sd.request">
      <PullRequestForm initialUnit={unit} />
    </RequireAction>
  );
}
