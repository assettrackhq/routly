export const View = ({ name }: { name: string }) => (
  <>
    <p>Use this as example</p>
    <p>Hello! {name}</p>
    <X as="dl" />
    <Y as={name} />
  </>
);
