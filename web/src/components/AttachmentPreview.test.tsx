import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AttachmentPreview } from './AttachmentPreview';

describe('AttachmentPreview', () => {
  it('renders the attachment API URL with an accessible name', () => {
    render(<AttachmentPreview vault="main" path="pictures/chart one.png" />);
    const image = screen.getByRole('img', { name: 'chart one.png' });
    expect(image).toHaveAttribute(
      'src',
      '/api/vaults/main/attachments/pictures/chart%20one.png',
    );
    expect(screen.getByText('pictures/chart one.png')).toBeInTheDocument();
  });

  it('shows a fallback when the image fails to load', () => {
    render(<AttachmentPreview vault="main" path="pictures/missing.png" />);
    fireEvent.error(screen.getByRole('img', { name: 'missing.png' }));
    expect(screen.getByText("couldn't load image")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'open image' })).toHaveAttribute(
      'href',
      '/api/vaults/main/attachments/pictures/missing.png',
    );
  });
});
